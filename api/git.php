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

/** Builds a git command targeting a repository (works across Windows drive letters without `cd /d`). */
function git_cmd($repo, $args) {
    return "git -C " . escapeshellarg($repo) . " " . $args;
}

/** Runs git in a repository. Returns [output (stdout + stderr), exit code]. */
function git_run($repo, $args) {
    $cmd = git_cmd($repo, $args) . " 2>&1";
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

/** A commit id typed by the client: hex only, so it can never be read as an option. */
function git_commit_id($hash) {
    $hash = strtolower(trim((string)$hash));
    if (!preg_match('/^[0-9a-f]{4,40}$/', $hash)) throw new Exception("Commit inválido.");
    return $hash;
}

/** A path inside the repository, as git prints it (never absolute, never "..", never an option). */
function git_rel_file($file) {
    $file = str_replace('\\', '/', (string)$file);
    if ($file === '' || $file[0] === '/' || $file[0] === '-' || preg_match('#(^|/)\.\.(/|$)#', $file) || preg_match('/^[A-Za-z]:/', $file)) {
        throw new Exception("Arquivo inválido.");
    }
    return $file;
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
            [$branchOut, $branchCode] = git_run($repo, "branch --show-current");
            if ($branchCode !== 0) {
                throw new Exception(trim($branchOut) ?: "Não foi possível ler o status do Git.");
            }
            $branch = trim($branchOut);
            
            // Ahead/Behind count
            $ahead = 0;
            $behind = 0;
            [$rev_count, $revCode] = git_run($repo, 'rev-list --left-right --count "HEAD...@{u}"');
            $rev_count = trim($rev_count);
            if ($revCode === 0 && $rev_count && preg_match('/^(\d+)\s+(\d+)$/', $rev_count, $matches)) {
                $ahead = (int)$matches[1];
                $behind = (int)$matches[2];
            }
            
            // Status (staged vs unstaged). -z keeps names with spaces/accents intact and
            // gives renames as "new\0old"; stderr (warnings) is not mixed into the list.
            $status_raw = shell_exec(git_cmd($repo, "status --porcelain=v1 -z") . git_null_redirect());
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
            
            echo json_encode([
                'success' => true,
                'branch' => $branch,
                'ahead' => $ahead,
                'behind' => $behind,
                'staged' => $staged,
                'unstaged' => $unstaged,
            ]);
            break;
            
        case 'git_log':
            // Commits for the history list: one record per commit, fields split by \x1f, records by \x1e.
            $repo = git_repo_path($_POST['repo'] ?? '');
            $limit = max(1, min(200, (int)($_POST['limit'] ?? 60)));
            $skip = max(0, (int)($_POST['skip'] ?? 0));
            $args = "log --topo-order --format=%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e"
                . " -n " . ($limit + 1) . " --skip=" . $skip;
            if (($_POST['all'] ?? '') === '1') $args .= " --all";
            // On Windows escapeshellarg() turns quotes, % and ! into spaces: drop them from the search.
            $search = trim(str_replace(['"', '%', '!', "\n", "\r"], ' ', (string)($_POST['search'] ?? '')));
            if ($search !== '') {
                // Message only: git AND-s --grep with --author, so both cannot be searched at once.
                $args .= " -i -F --grep=" . escapeshellarg($search);
            }
            [$out, $code] = git_run($repo, $args);
            if ($code !== 0) {
                // An empty repository has no HEAD yet: that is an empty history, not an error.
                if (stripos($out, 'does not have any commits') !== false || stripos($out, 'bad default revision') !== false) {
                    echo json_encode(['success' => true, 'commits' => [], 'has_more' => false]);
                    break;
                }
                throw new Exception(trim($out) ?: "Não foi possível ler o histórico.");
            }
            $commits = [];
            foreach (explode("\x1e", $out) as $rec) {
                $rec = trim($rec, "\r\n");
                if ($rec === '') continue;
                $f = explode("\x1f", $rec);
                if (count($f) < 8) continue;
                $commits[] = [
                    'hash' => $f[0],
                    'short' => $f[1],
                    'parents' => $f[2] === '' ? [] : explode(' ', $f[2]),
                    'author' => $f[3],
                    'email' => $f[4],
                    'time' => (int)$f[5],
                    'refs' => $f[6] === '' ? [] : array_map('trim', explode(',', $f[6])),
                    'subject' => $f[7],
                ];
            }
            $hasMore = count($commits) > $limit;
            if ($hasMore) array_pop($commits);
            [$head] = git_run($repo, "rev-parse HEAD");
            echo json_encode([
                'success' => true,
                'commits' => $commits,
                'has_more' => $hasMore,
                'head' => preg_match('/^[0-9a-f]{40}$/', trim($head)) ? trim($head) : null,
                'filtered' => $search !== '',
            ]);
            break;

        case 'git_commit_show':
            // Full message and changed files (with +/- counts) of one commit.
            $repo = git_repo_path($_POST['repo'] ?? '');
            $hash = git_commit_id($_POST['hash'] ?? '');
            [$meta, $code] = git_run($repo, "show -s --format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%B " . $hash);
            if ($code !== 0) throw new Exception(trim($meta) ?: "Commit não encontrado.");
            $m = explode("\x1f", $meta, 8);
            $full = $m[0];
            $parents = $m[1] === '' ? [] : explode(' ', $m[1]);
            // Changes against the first parent (a merge shows what it brought into the branch).
            $base = $parents ? $parents[0] : null;
            $range = $base ? escapeshellarg($base) . " " . $full : "--root " . $full;
            [$ns] = git_run($repo, "diff-tree -r -M --no-commit-id -z --name-status " . $range);
            [$num] = git_run($repo, "diff-tree -r -M --no-commit-id -z --numstat " . $range);
            $files = [];
            $parts = explode("\0", rtrim($ns, "\0"));
            for ($i = 0; $i < count($parts); $i++) {
                $st = $parts[$i];
                if ($st === '') continue;
                $sc = $st[0];
                if ($sc === 'R' || $sc === 'C') {
                    $files[] = ['status' => $sc, 'old_file' => $parts[$i + 1] ?? '', 'file' => $parts[$i + 2] ?? '', 'add' => null, 'del' => null];
                    $i += 2;
                } else {
                    $files[] = ['status' => $sc, 'old_file' => $parts[$i + 1] ?? '', 'file' => $parts[$i + 1] ?? '', 'add' => null, 'del' => null];
                    $i += 1;
                }
            }
            // numstat -z: "add\tdel\tpath\0", or "add\tdel\t\0old\0new\0" for renames.
            $stats = [];
            $np = explode("\0", $num);
            for ($i = 0; $i < count($np); $i++) {
                if (!preg_match('/^(-|\d+)\t(-|\d+)\t(.*)$/s', $np[$i], $mm)) continue;
                $path = $mm[3];
                if ($path === '') { $path = $np[$i + 2] ?? ''; $i += 2; }
                $stats[$path] = [$mm[1] === '-' ? null : (int)$mm[1], $mm[2] === '-' ? null : (int)$mm[2], $mm[1] === '-'];
            }
            foreach ($files as &$f) {
                if (isset($stats[$f['file']])) {
                    [$f['add'], $f['del'], $f['binary']] = $stats[$f['file']];
                }
            }
            unset($f);
            [$branches] = git_run($repo, "branch -a --contains " . $full . " --format=%(refname)");
            echo json_encode([
                'success' => true,
                'hash' => $full,
                'parents' => $parents,
                'author' => $m[2],
                'email' => $m[3],
                'time' => (int)$m[4],
                'committer' => $m[5],
                'commit_time' => (int)$m[6],
                'message' => rtrim($m[7] ?? ''),
                'files' => $files,
                // Full ref names, so "origin/HEAD" (short name "origin") can be left out.
                'branches' => array_values(array_map(function ($b) {
                    return preg_replace('#^refs/(heads|remotes)/#', '', $b);
                }, array_filter(array_map('trim', explode("\n", $branches)), function ($b) {
                    return strpos($b, 'refs/') === 0 && substr($b, -5) !== '/HEAD';
                }))),
            ]);
            break;

        case 'git_commit_file':
            // A file before (first parent) and after one commit, for the side-by-side diff.
            $repo = git_repo_path($_POST['repo'] ?? '');
            $hash = git_commit_id($_POST['hash'] ?? '');
            $file = git_rel_file($_POST['file'] ?? '');
            $oldFile = ($_POST['old_file'] ?? '') !== '' ? git_rel_file($_POST['old_file']) : $file;
            [$parents] = git_run($repo, "rev-list --parents -n 1 " . $hash);
            $p = preg_split('/\s+/', trim($parents));
            $parent = $p[1] ?? null;
            $old = '';
            if ($parent) {
                [$old, $ok] = git_show_raw($repo, $parent . ':' . $oldFile);
                if (!$ok) $old = '';
            }
            [$new, $ok] = git_show_raw($repo, $hash . ':' . $file);
            if (!$ok) $new = '';
            $binary = strpos(substr($old, 0, 8000), "\0") !== false || strpos(substr($new, 0, 8000), "\0") !== false;
            echo json_encode([
                'success' => true,
                'old' => $binary ? '' : $old,
                'new' => $binary ? '' : $new,
                'binary' => $binary,
            ]);
            break;

        case 'git_branches':
            $repo = git_repo_path($_POST['repo'] ?? '');
            [$out, $localCode] = git_run($repo, "branch --format=%(refname:short)");
            if ($localCode !== 0) {
                throw new Exception(trim($out) ?: "Não foi possível listar as branches.");
            }
            $local = array_values(array_filter(array_map('trim', explode("\n", $out)), 'strlen'));
            [$out, $remoteCode] = git_run($repo, "branch -r --format=%(refname:short)");
            $remote = $remoteCode === 0 ? array_values(array_filter(array_map('trim', explode("\n", $out)), function ($b) {
                return $b !== '' && substr($b, -5) !== '/HEAD' && strpos($b, '/') !== false;
            })) : [];
            [$current, $currentCode] = git_run($repo, "branch --show-current");
            [$stashes, $stashCode] = git_run($repo, "stash list --format=%gd%x09%s");
            $stashList = [];
            if ($stashCode === 0) {
                foreach (array_filter(explode("\n", $stashes), 'strlen') as $line) {
                    [$ref, $subject] = array_pad(explode("\t", $line, 2), 2, '');
                    $stashList[] = ['ref' => $ref, 'message' => $subject];
                }
            }
            [$last, $lastCode] = git_run($repo, "log -1 --format=%h%x09%s");
            [$pushed, $pushedCode] = git_run($repo, "branch -r --contains HEAD");
            echo json_encode([
                'success' => true,
                'current' => $currentCode === 0 ? trim($current) : '',
                'local' => $local,
                'remote' => $remote,
                'stashes' => $stashList,
                'last_commit' => $lastCode === 0 && trim($last) !== '' ? array_combine(['hash', 'subject'], array_pad(explode("\t", trim($last), 2), 2, '')) : null,
                'last_commit_pushed' => $pushedCode === 0 && trim($pushed) !== '',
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
            
            $output = (string)shell_exec(git_cmd($repo, "diff HEAD -- " . escapeshellarg($file)) . " 2>&1");
            
            // Se o output estiver vazio, mas o arquivo existir e for untracked
            if (empty(trim($output)) && file_exists($repo . '/' . $file)) {
                $status = (string)shell_exec(git_cmd($repo, "status --porcelain -- " . escapeshellarg($file)) . " 2>&1");
                if (strpos($status, '??') !== false) {
                    // É um arquivo novo (untracked). Vamos fazer um diff entre nada e o arquivo
                    $output = (string)shell_exec(git_cmd($repo, "diff --no-index -- /dev/null " . escapeshellarg($file)) . " 2>&1");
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
            
            if ($git_action === 'stage') {
                $output = shell_exec(git_cmd($repo, "add -- " . escapeshellarg($file)) . " 2>&1");
            } elseif ($git_action === 'unstage') {
                $output = shell_exec(git_cmd($repo, "reset -q HEAD -- " . escapeshellarg($file)) . " 2>&1");
            } elseif ($git_action === 'revert') {
                $output = (string)shell_exec(git_cmd($repo, "checkout HEAD -- " . escapeshellarg($file)) . " 2>&1");
                // If it's untracked, checkout won't work, we might need to rm it, but checkout is safer.
                if (strpos($output, 'error: pathspec') !== false) {
                    $output = shell_exec(git_cmd($repo, "clean -f -- " . escapeshellarg($file)) . " 2>&1");
                }
            } elseif ($git_action === 'commit') {
                if (trim($msg) === '') throw new Exception("Escreva a mensagem do commit.");
                // Message goes through a file: on Windows escapeshellarg() turns quotes and % into spaces.
                $msgFile = tempnam(sys_get_temp_dir(), 'kwmsg');
                file_put_contents($msgFile, $msg);
                $output = shell_exec(git_cmd($repo, "commit -F " . escapeshellarg($msgFile)) . " 2>&1");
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
                $output = shell_exec(git_cmd($repo, "pull") . " 2>&1");
            } elseif ($git_action === 'push') {
                $output = shell_exec(git_cmd($repo, "push") . " 2>&1");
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
