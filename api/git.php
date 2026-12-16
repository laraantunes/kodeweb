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

/** Runs git in a repository. Returns [output (stdout + stderr), exit code]. */
function git_run($repo, $args) {
    $cmd = "cd " . escapeshellarg($repo) . " && git " . $args . " 2>&1";
    $out = [];
    $code = 0;
    exec($cmd, $out, $code);
    return [implode("\n", $out), $code];
}

/** Exact bytes of "git show <spec>" (exec() would trim line ends). Returns [content, ok]. */
function git_show_raw($repo, $spec) {
    $proc = proc_open('git show ' . escapeshellarg($spec), [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $repo);
    if (!is_resource($proc)) return ['', false];
    $content = stream_get_contents($pipes[1]);
    stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    return [$content, proc_close($proc) === 0];
}

/** Repository (inside the workspace) that contains a workspace file, and the file path relative to it. */
function git_repo_for_file($relativeFile) {
    $abs = get_item_path($relativeFile);
    $root = realpath(WORKSPACE_ROOT) ?: WORKSPACE_ROOT;
    $dir = is_dir($abs) ? $abs : dirname($abs);
    for ($i = 0; $i < 40; $i++) {
        if (is_dir($dir . DIRECTORY_SEPARATOR . '.git')) {
            $repo = git_repo_path($dir);
            $rel = ltrim(str_replace('\\', '/', substr(realpath($abs) ?: $abs, strlen($repo))), '/');
            return [$repo, $rel];
        }
        $parent = dirname($dir);
        if ($parent === $dir || strlen($parent) < strlen(rtrim($root, '/\\'))) break;
        $dir = $parent;
    }
    throw new Exception("Este arquivo não está em um repositório Git do workspace.");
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
            
        case 'git_branches':
            $repo = git_repo_path($_POST['repo'] ?? '');
            [$out] = git_run($repo, "branch --format=%(refname:short)");
            $local = array_values(array_filter(array_map('trim', explode("\n", $out)), 'strlen'));
            [$out] = git_run($repo, "branch -r --format=%(refname:short)");
            $remote = array_values(array_filter(array_map('trim', explode("\n", $out)), function ($b) {
                return $b !== '' && substr($b, -5) !== '/HEAD' && strpos($b, '/') !== false;
            }));
            [$current] = git_run($repo, "branch --show-current");
            [$stashes] = git_run($repo, "stash list --format=%gd%x09%s");
            $stashList = [];
            foreach (array_filter(explode("\n", $stashes), 'strlen') as $line) {
                [$ref, $subject] = array_pad(explode("\t", $line, 2), 2, '');
                $stashList[] = ['ref' => $ref, 'message' => $subject];
            }
            [$last, $lastCode] = git_run($repo, "log -1 --format=%h%x09%s");
            [$pushed] = git_run($repo, "branch -r --contains HEAD");
            echo json_encode([
                'success' => true,
                'current' => trim($current),
                'local' => $local,
                'remote' => $remote,
                'stashes' => $stashList,
                'last_commit' => $lastCode === 0 && trim($last) !== '' ? array_combine(['hash', 'subject'], array_pad(explode("\t", trim($last), 2), 2, '')) : null,
                'last_commit_pushed' => trim($pushed) !== '',
            ]);
            break;

        case 'git_blame':
            [$repo, $rel] = git_repo_for_file($_POST['path'] ?? '');
            [$out, $code] = git_run($repo, "blame --line-porcelain -- " . escapeshellarg($rel));
            if ($code !== 0) throw new Exception(trim($out) ?: "Não foi possível obter o blame.");
            $lines = [];
            $commits = [];
            $cur = null;
            foreach (explode("\n", $out) as $l) {
                if (preg_match('/^([0-9a-f]{40}) \d+ (\d+)/', $l, $m)) {
                    $cur = ['hash' => $m[1], 'line' => (int)$m[2]];
                    continue;
                }
                if ($cur === null) continue;
                if (strpos($l, "\t") === 0) {
                    $h = $cur['hash'];
                    $info = $commits[$h] ?? [];
                    $lines[] = [
                        'line' => $cur['line'],
                        'hash' => substr($h, 0, 7),
                        'author' => $info['author'] ?? '',
                        'time' => $info['time'] ?? 0,
                        'summary' => $info['summary'] ?? '',
                        'text' => substr($l, 1),
                    ];
                    $cur = null;
                } elseif (strpos($l, 'author ') === 0) {
                    $commits[$cur['hash']]['author'] = substr($l, 7);
                } elseif (strpos($l, 'author-time ') === 0) {
                    $commits[$cur['hash']]['time'] = (int)substr($l, 12);
                } elseif (strpos($l, 'summary ') === 0) {
                    $commits[$cur['hash']]['summary'] = substr($l, 8);
                }
            }
            echo json_encode(['success' => true, 'file' => $rel, 'lines' => $lines]);
            break;

        case 'git_file_versions':
            // Old (HEAD or index) and new (index or working tree) text of a file, for the side-by-side diff.
            $repo = git_repo_path($_POST['repo'] ?? '');
            $file = (string)($_POST['file'] ?? '');
            $staged = ($_POST['staged'] ?? '') === '1';
            if ($file === '' || strpos($file, '..') !== false) throw new Exception("Arquivo inválido.");
            [$old, $oldOk] = git_show_raw($repo, ($staged ? 'HEAD' : '') . ':' . $file);
            $tracked = $oldOk;
            if (!$oldOk && !$staged) {
                // Not in the index: a new, untracked file.
                $old = '';
            } elseif (!$oldOk) {
                $old = ''; // staged new file: nothing in HEAD
            }
            if ($staged) {
                [$new, $newOk] = git_show_raw($repo, ':' . $file);
                if (!$newOk) $new = '';
            } else {
                $abs = $repo . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $file);
                $new = is_file($abs) ? file_get_contents($abs) : '';
            }
            $binary = strpos(substr($old, 0, 8000), "\0") !== false || strpos(substr($new, 0, 8000), "\0") !== false;
            echo json_encode([
                'success' => true,
                'old' => $binary ? '' : $old,
                'new' => $binary ? '' : $new,
                'staged' => $staged,
                'tracked' => $tracked,
                'binary' => $binary,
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
            } elseif ($git_action === 'checkout' || $git_action === 'create_branch') {
                $branch = trim((string)($_POST['branch'] ?? ''));
                [$chk, $chkCode] = git_run($repo, "check-ref-format --branch " . escapeshellarg($branch));
                if ($branch === '' || $chkCode !== 0 || $branch[0] === '-') throw new Exception("Nome de branch inválido.");
                if ($git_action === 'create_branch') {
                    [$output, $code] = git_run($repo, "switch -c " . escapeshellarg($branch));
                } else {
                    // A remote branch ("origin/x") becomes a local tracking branch "x".
                    [$output, $code] = git_run($repo, "switch " . (($_POST['remote'] ?? '') === '1' ? '--track ' : '') . escapeshellarg($branch));
                }
                if ($code !== 0) throw new Exception(trim($output));
            } elseif ($git_action === 'stash') {
                $args = "stash push --include-untracked";
                if (trim($msg) !== '') $args .= " -m " . escapeshellarg(str_replace(['"', '%', '!'], "'", $msg));
                [$output, $code] = git_run($repo, $args);
                if ($code !== 0) throw new Exception(trim($output));
            } elseif ($git_action === 'stash_pop' || $git_action === 'stash_drop') {
                $ref = (string)($_POST['ref'] ?? 'stash@{0}');
                if (!preg_match('/^stash@\{\d+\}$/', $ref)) throw new Exception("Stash inválido.");
                [$output, $code] = git_run($repo, ($git_action === 'stash_pop' ? "stash pop " : "stash drop ") . escapeshellarg($ref));
                if ($code !== 0) throw new Exception(trim($output));
            } elseif ($git_action === 'undo_commit') {
                // Keeps the changes staged. Refused when the commit is already on a remote.
                [$pushed] = git_run($repo, "branch -r --contains HEAD");
                if (trim($pushed) !== '') throw new Exception("O último commit já foi enviado (push). Desfazer aqui reescreveria o histórico remoto.");
                [$parents] = git_run($repo, "rev-list --count HEAD");
                if ((int)trim($parents) < 2) throw new Exception("Este é o primeiro commit do repositório.");
                [$output, $code] = git_run($repo, "reset --soft HEAD~1");
                if ($code !== 0) throw new Exception(trim($output));
            } elseif ($git_action === 'apply_patch') {
                // Stage or unstage selected hunks: the client sends a patch built from them.
                // Base64: form fields get their line breaks turned into CRLF by the browser.
                $patch = (string)base64_decode((string)($_POST['patch_b64'] ?? ''), true);
                if (trim($patch) === '') throw new Exception("Nada para aplicar.");
                $patchFile = tempnam(sys_get_temp_dir(), 'kwpatch');
                file_put_contents($patchFile, $patch); // lines keep their own "\r" when the file uses CRLF
                $reverse = ($_POST['reverse'] ?? '') === '1' ? ' --reverse' : '';
                [$output, $code] = git_run($repo, "apply --cached --whitespace=nowarn" . $reverse . " " . escapeshellarg($patchFile));
                @unlink($patchFile);
                if ($code !== 0) throw new Exception(trim($output) ?: "O trecho não pôde ser aplicado.");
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
