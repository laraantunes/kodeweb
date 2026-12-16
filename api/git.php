<?php
require_once __DIR__ . '/base.php';

/** Only repositories inside the workspace are accepted (the UI lists them via git_repos). */
function git_repo_path($repo) {
    $real = realpath((string)$repo);
    $root = realpath(WORKSPACE_ROOT) ?: WORKSPACE_ROOT;
    if ($real === false || !is_dir($real . DIRECTORY_SEPARATOR . '.git')) {
        throw new Exception("Repositório inválido.");
    }
    $rootSep = rtrim($root, '/\\') . DIRECTORY_SEPARATOR;
    if ($real !== $root && strpos($real . DIRECTORY_SEPARATOR, $rootSep) !== 0) {
        throw new Exception("Repositório fora do workspace.");
    }
    return $real;
}

function git_null_redirect() {
    return strtoupper(substr(PHP_OS, 0, 3)) === 'WIN' ? ' 2>NUL' : ' 2>/dev/null';
}

try {
    switch ($action) {
        case 'git_repos':
            $git_dirs = [];
            $patterns = [
                WORKSPACE_ROOT . '/.git',
                WORKSPACE_ROOT . '/*/.git',
                WORKSPACE_ROOT . '/*/*/.git',
                WORKSPACE_ROOT . '/*/*/*/.git'
            ];
            foreach ($patterns as $pattern) {
                $matches = glob($pattern, GLOB_ONLYDIR);
                if ($matches) {
                    foreach ($matches as $dir) {
                        $parent = dirname($dir);
                        $relative = ltrim(str_replace('\\', '/', get_relative_path($parent)), '/');
                        if (empty($relative)) $relative = '/ (Workspace Root)';
                        $git_dirs[] = [
                            'path' => $parent,
                            'name' => $relative
                        ];
                    }
                }
            }
            
            echo json_encode(['success' => true, 'repos' => $git_dirs]);
            break;
            
        case 'git_status':
            $repo = git_repo_path($_POST['repo'] ?? '');
            
            // Branch
            $branch = trim(shell_exec("cd " . escapeshellarg($repo) . " && git branch --show-current 2>&1"));
            
            // Ahead/Behind count
            $ahead = 0;
            $behind = 0;
            $rev_count = trim(shell_exec("cd " . escapeshellarg($repo) . " && git rev-list --left-right --count \"HEAD...@{u}\" 2>&1"));
            if ($rev_count && preg_match('/^(\d+)\s+(\d+)$/', $rev_count, $matches)) {
                $ahead = (int)$matches[1];
                $behind = (int)$matches[2];
            }
            
            // Status (staged vs unstaged). -z keeps names with spaces/accents intact and
            // gives renames as "new\0old"; stderr (warnings) is not mixed into the list.
            $status_raw = shell_exec("cd " . escapeshellarg($repo) . " && git status --porcelain=v1 -z" . git_null_redirect());
            $staged = [];
            $unstaged = [];
            
            if ($status_raw) {
                $entries = explode("\0", rtrim($status_raw, "\0"));
                for ($i = 0; $i < count($entries); $i++) {
                    $line = $entries[$i];
                    if (strlen($line) < 4) continue;
                    $x = $line[0];
                    $y = $line[1];
                    $file = substr($line, 3);
                    if ($x === 'R' || $x === 'C') {
                        $i++; // next entry is the original path
                    }
                    
                    if ($x === '?' && $y === '?') {
                        $unstaged[] = ['file' => $file, 'status' => '?'];
                        continue;
                    }
                    if ($x !== ' ') {
                        $staged[] = ['file' => $file, 'status' => $x];
                    }
                    if ($y !== ' ') {
                        $unstaged[] = ['file' => $file, 'status' => $y];
                    }
                }
            }
            
            // Tree
            $tree_raw = shell_exec("cd " . escapeshellarg($repo) . " && git log --graph --oneline --all -n 30 2>&1");
            $tree = [];
            if ($tree_raw) {
                $lines = explode("\n", rtrim($tree_raw));
                foreach($lines as $line) {
                    $tree[] = $line; // shown with textContent in the UI
                }
            }
            
            echo json_encode([
                'success' => true,
                'branch' => $branch,
                'ahead' => $ahead,
                'behind' => $behind,
                'staged' => $staged,
                'unstaged' => $unstaged,
                'tree' => $tree
            ]);
            break;
            
        case 'git_diff':
            $repo = git_repo_path($_POST['repo'] ?? '');
            $file = $_POST['file'] ?? '';
            
            $output = shell_exec("cd " . escapeshellarg($repo) . " && git diff HEAD -- " . escapeshellarg($file) . " 2>&1");
            
            // Se o output estiver vazio, mas o arquivo existir e for untracked
            if (empty(trim($output)) && file_exists($repo . '/' . $file)) {
                $status = shell_exec("cd " . escapeshellarg($repo) . " && git status --porcelain -- " . escapeshellarg($file) . " 2>&1");
                if (strpos($status, '??') !== false) {
                    // É um arquivo novo (untracked). Vamos fazer um diff entre nada e o arquivo
                    $output = shell_exec("cd " . escapeshellarg($repo) . " && git diff --no-index -- /dev/null " . escapeshellarg($file) . " 2>&1");
                }
            }
            
            echo json_encode(['success' => true, 'output' => $output]);
            break;
            
        case 'git_action':
            $repo = git_repo_path($_POST['repo'] ?? '');
            $git_action = $_POST['git_action'] ?? '';
            $file = $_POST['file'] ?? '';
            $msg = $_POST['message'] ?? '';
            
            $output = "";
            $cmd_base = "cd " . escapeshellarg($repo) . " && ";
            
            if ($git_action === 'stage') {
                $output = shell_exec($cmd_base . "git add -- " . escapeshellarg($file) . " 2>&1");
            } elseif ($git_action === 'unstage') {
                $output = shell_exec($cmd_base . "git reset -q HEAD -- " . escapeshellarg($file) . " 2>&1");
            } elseif ($git_action === 'revert') {
                $output = shell_exec($cmd_base . "git checkout HEAD -- " . escapeshellarg($file) . " 2>&1");
                // If it's untracked, checkout won't work, we might need to rm it, but checkout is safer.
                if (strpos($output, 'error: pathspec') !== false) {
                    $output = shell_exec($cmd_base . "git clean -f -- " . escapeshellarg($file) . " 2>&1");
                }
            } elseif ($git_action === 'commit') {
                if (trim($msg) === '') throw new Exception("Escreva a mensagem do commit.");
                // Message goes through a file: on Windows escapeshellarg() turns quotes and % into spaces.
                $msgFile = tempnam(sys_get_temp_dir(), 'kwmsg');
                file_put_contents($msgFile, $msg);
                $output = shell_exec($cmd_base . "git commit -F " . escapeshellarg($msgFile) . " 2>&1");
                @unlink($msgFile);
            } elseif ($git_action === 'pull') {
                $output = shell_exec($cmd_base . "git pull 2>&1");
            } elseif ($git_action === 'push') {
                $output = shell_exec($cmd_base . "git push 2>&1");
            } else {
                throw new Exception("Ação Git desconhecida.");
            }
            
            echo json_encode(['success' => true, 'output' => $output]);
            break;

        default:
            throw new Exception("Ação desconhecida ou não suportada neste módulo: $action");
    }
} catch (Exception $e) {
    http_response_code(400);
    
    kodeweb_log_error($action, $e->getMessage());
    
    echo json_encode([
        'success' => false,
        'message' => $e->getMessage()
    ]);
}
