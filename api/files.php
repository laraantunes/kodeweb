<?php
require_once __DIR__ . '/base.php';

try {
    switch ($action) {
        case 'files_list':
            // List files in a directory on-demand
            $relativePath = $_GET['path'] ?? '';
            $absPath = get_absolute_path($relativePath);
            
            if (!is_dir($absPath)) {
                throw new Exception("Diretório não encontrado: " . htmlspecialchars($relativePath));
            }
            
            $items = [];
            $files = scandir($absPath);
            foreach ($files as $file) {
                if ($file === '.' || $file === '..') continue;
                
                $fullPath = $absPath . DIRECTORY_SEPARATOR . $file;
                $isDir = is_dir($fullPath);
                
                // Get path relative to WORKSPACE_ROOT
                $itemRelPath = get_relative_path($fullPath);
                
                $items[] = [
                    'name' => $file,
                    'path' => $itemRelPath,
                    'is_dir' => $isDir,
                    'size' => $isDir ? 0 : filesize($fullPath),
                    'ext' => $isDir ? '' : pathinfo($file, PATHINFO_EXTENSION)
                ];
            }
            
            // Sort directories first, then files alphabetically
            usort($items, function($a, $b) {
                if ($a['is_dir'] && !$b['is_dir']) return -1;
                if (!$a['is_dir'] && $b['is_dir']) return 1;
                return strcasecmp($a['name'], $b['name']);
            });
            
            echo json_encode(['success' => true, 'files' => $items]);
            break;

        // "Abrir na IDE" vindo do KodeWeb Explorer: caminho absoluto -> caminho no workspace
        case 'file_locate':
            $real = realpath((string)($_POST['abs_path'] ?? ''));
            $root = rtrim(realpath(WORKSPACE_ROOT) ?: WORKSPACE_ROOT, '/\\');
            $norm = fn($p) => str_replace('\\', '/', $p);
            $cmp = PHP_OS_FAMILY === 'Windows' ? 'strncasecmp' : 'strncmp';
            if ($real === false || !is_file($real)) {
                throw new Exception("Arquivo não encontrado.");
            }
            if ($cmp($norm($real), $norm($root) . '/', strlen($root) + 1) !== 0) {
                throw new Exception("Este arquivo está fora do workspace da IDE.");
            }
            $rel = $norm(ltrim(substr($real, strlen($root)), '/\\'));
            echo json_encode(['success' => true, 'path' => $rel, 'name' => basename($real)]);
            break;

        case 'file_read':
            $relativePath = $_POST['path'] ?? $_GET['path'] ?? '';
            
            // Ignore virtual tabs
            if ($relativePath === 'db_explorer' || $relativePath === 'git_explorer' || strpos($relativePath, 'ftp_explorer_') === 0 || strpos($relativePath, 'plugin_') === 0) {
                echo json_encode(['success' => true, 'content' => '']);
                break;
            }
            
            $absPath = get_absolute_path($relativePath);
            
            if (!file_exists($absPath) || is_dir($absPath)) {
                throw new Exception("Arquivo não encontrado: " . htmlspecialchars($relativePath));
            }
            
            clearstatcache(true, $absPath);
            $content = file_get_contents($absPath);
            echo json_encode(['success' => true, 'content' => $content, 'mtime' => filemtime($absPath), 'editorconfig' => kodeweb_editorconfig($absPath)]);
            break;

        case 'file_serve':
            $relativePath = $_GET['path'] ?? '';
            $absPath = get_absolute_path($relativePath);
            
            if (!file_exists($absPath) || is_dir($absPath)) {
                http_response_code(404);
                exit("Arquivo não encontrado.");
            }
            
            $mimeType = @mime_content_type($absPath);
            if (!$mimeType) {
                $mimeType = 'application/octet-stream';
            }
            
            $ext = strtolower(pathinfo($absPath, PATHINFO_EXTENSION));
            $mimes = [
                'svg' => 'image/svg+xml',
                'css' => 'text/css',
                'js' => 'application/javascript',
                'json' => 'application/json',
                'png' => 'image/png',
                'jpg' => 'image/jpeg',
                'jpeg' => 'image/jpeg',
                'gif' => 'image/gif',
                'webp' => 'image/webp',
                'ico' => 'image/x-icon'
            ];
            if (isset($mimes[$ext])) {
                $mimeType = $mimes[$ext];
            }
            
            header('Content-Type: ' . $mimeType);
            header('Content-Length: ' . filesize($absPath));
            header('X-Content-Type-Options: nosniff');
            // SVG/HTML/XML can carry scripts: never let them run with the IDE session.
            if (in_array($ext, ['svg', 'html', 'htm', 'xhtml', 'xml'], true) || stripos($mimeType, 'html') !== false) {
                header("Content-Security-Policy: sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
            }
            readfile($absPath);
            exit;

        case 'file_save':
            $relativePath = $_POST['path'] ?? '';
            $content = $_POST['content'] ?? '';
            $absPath = get_item_path($relativePath);
            if (is_dir($absPath)) {
                throw new Exception("O caminho é uma pasta.");
            }

            // The file changed on disk since it was opened (git pull, Explorer, another tab)?
            $expected = $_POST['expected_mtime'] ?? '';
            $force = ($_POST['force'] ?? '') === '1';
            clearstatcache(true, $absPath);
            if (!$force && $expected !== '' && file_exists($absPath) && (string)filemtime($absPath) !== (string)$expected) {
                http_response_code(409);
                echo json_encode([
                    'success' => false,
                    'conflict' => true,
                    'disk_mtime' => filemtime($absPath),
                    'message' => 'O arquivo foi alterado no disco depois que você abriu.'
                ]);
                break;
            }

            // Ensure parent directory exists
            $parentDir = dirname($absPath);
            if (!is_dir($parentDir)) {
                mkdir($parentDir, 0755, true);
            }
            
            if (file_put_contents($absPath, $content) === false) {
                throw new Exception("Falha ao salvar o arquivo.");
            }
            clearstatcache(true, $absPath);
            echo json_encode(['success' => true, 'mtime' => filemtime($absPath)]);
            break;

        case 'file_create':
            $parentPath = $_POST['parent_path'] ?? '';
            $name = $_POST['name'] ?? '';
            $type = $_POST['type'] ?? 'file'; // 'file' or 'dir'
            
            if (trim($name) === '') {
                throw new Exception("O nome não pode ser vazio.");
            }
            
            // The name may hold subfolders ("src/new.js"); every segment is checked.
            $absPath = get_item_path(rtrim($parentPath, '/\\') . '/' . $name);
            
            if (file_exists($absPath)) {
                throw new Exception("Arquivo ou pasta já existe.");
            }
            
            if ($type === 'dir') {
                if (!mkdir($absPath, 0755, true)) {
                    throw new Exception("Falha ao criar diretório.");
                }
            } else {
                if (file_put_contents($absPath, '') === false) {
                    throw new Exception("Falha ao criar arquivo.");
                }
            }
            
            echo json_encode(['success' => true, 'path' => get_relative_path($absPath)]);
            break;

        case 'file_upload':
            $targetDir = $_POST['target_dir'] ?? '';
            $relativePath = $_POST['relative_path'] ?? ''; // preserve folder structure
            
            if (empty($_FILES['file'])) {
                throw new Exception("Nenhum arquivo enviado.");
            }
            
            $file = $_FILES['file'];
            if ($file['error'] !== UPLOAD_ERR_OK) {
                throw new Exception("Erro no upload do arquivo.");
            }
            
            $inner = !empty($relativePath) ? $relativePath : valid_item_name(basename($file['name']));
            $finalPath = get_item_path(rtrim($targetDir, '/\\') . '/' . $inner);
            
            $finalDir = dirname($finalPath);
            if (!is_dir($finalDir)) {
                mkdir($finalDir, 0755, true);
            }
            
            if (!move_uploaded_file($file['tmp_name'], $finalPath)) {
                throw new Exception("Falha ao mover arquivo enviado.");
            }
            
            echo json_encode(['success' => true]);
            break;

        case 'file_rename':
            $relativePath = $_POST['path'] ?? '';
            $newName = $_POST['new_name'] ?? '';
            
            if (empty($newName)) {
                throw new Exception("O novo nome não pode ser vazio.");
            }
            
            $newName = valid_item_name($newName);
            $absPath = get_item_path($relativePath);
            if (!file_exists($absPath)) {
                throw new Exception("Item não existe.");
            }
            $absParent = dirname($absPath);
            $newAbsPath = $absParent . DIRECTORY_SEPARATOR . $newName;
            
            if (file_exists($newAbsPath)) {
                throw new Exception("Um arquivo com o novo nome já existe.");
            }
            
            if (!rename($absPath, $newAbsPath)) {
                throw new Exception("Falha ao renomear.");
            }
            
            echo json_encode(['success' => true, 'path' => get_relative_path($newAbsPath)]);
            break;

        case 'file_delete':
            $relativePath = $_POST['path'] ?? '';
            $absPath = get_item_path($relativePath);
            
            if (!file_exists($absPath) && !is_link($absPath)) {
                throw new Exception("Item não existe.");
            }
            
            if (is_link($absPath)) {
                // A link is removed itself; its target is never touched.
                if (!(@unlink($absPath) || @rmdir($absPath))) {
                    throw new Exception("Falha ao remover o link.");
                }
            } elseif (is_dir($absPath)) {
                // Delete directory and contents
                $deleteDir = function($dirPath) use (&$deleteDir) {
                    $files = array_diff(scandir($dirPath), ['.', '..']);
                    foreach ($files as $file) {
                        $p = $dirPath . DIRECTORY_SEPARATOR . $file;
                        if (is_dir($p) && !is_link($p)) {
                            $deleteDir($p);
                        } else {
                            @chmod($p, 0777);
                            @unlink($p);
                        }
                    }
                    @chmod($dirPath, 0777);
                    return @rmdir($dirPath);
                };
                if (!$deleteDir($absPath)) {
                    $err = error_get_last();
                    $errMsg = $err ? $err['message'] : 'Erro desconhecido';
                    throw new Exception("Falha ao deletar diretório: " . $errMsg);
                }
            } else {
                @chmod($absPath, 0777);
                if (!@unlink($absPath)) {
                    $err = error_get_last();
                    $errMsg = $err ? $err['message'] : 'Erro desconhecido';
                    throw new Exception("Falha ao deletar arquivo: " . $errMsg);
                }
            }
            
            echo json_encode(['success' => true]);
            break;

        case 'files_list_recursive':
            $dir_param = $_GET['dir'] ?? $_POST['dir'] ?? '';
            $base_dir = empty($dir_param) ? WORKSPACE_ROOT : get_absolute_path($dir_param);
            
            if (!is_dir($base_dir)) {
                // If it's a file, just return it
                if (file_exists($base_dir)) {
                    $itemRelPath = get_relative_path($base_dir);
                    echo json_encode(['success' => true, 'files' => [['name' => basename($base_dir), 'path' => $itemRelPath]]]);
                } else {
                    throw new Exception("Diretório ou arquivo não encontrado.");
                }
                break;
            }
            
            $items = [];
            $exclude_dirs = ['node_modules', 'vendor', '.git', 'connections', '.gemini'];
            
            $scan = function($dir) use (&$scan, &$items, $exclude_dirs) {
                if (!is_dir($dir)) return;
                $files = scandir($dir);
                if ($files === false) return;
                
                foreach ($files as $file) {
                    if ($file === '.' || $file === '..') continue;
                    
                    $fullPath = $dir . DIRECTORY_SEPARATOR . $file;
                    $isDir = is_dir($fullPath);
                    
                    if ($isDir) {
                        if (in_array($file, $exclude_dirs)) continue;
                        $scan($fullPath);
                    } else {
                        $itemRelPath = get_relative_path($fullPath);
                        $items[] = [
                            'name' => $file,
                            'path' => $itemRelPath
                        ];
                    }
                }
            };
            
            $scan($base_dir);
            echo json_encode([
                'success' => true,
                'files' => $items
            ]);
            break;

        case 'files_search':
        case 'files_replace':
            // Search (and optionally replace) text across the workspace files.
            $query = (string)($_POST['query'] ?? '');
            if ($query === '') {
                throw new Exception("Digite o texto da busca.");
            }
            $useRegex = ($_POST['regex'] ?? '') === '1';
            $caseSensitive = ($_POST['case'] ?? '') === '1';
            $wholeWord = ($_POST['word'] ?? '') === '1';
            // The delimiter is "~": escape it in a user regex (preg_quote already does it for plain text).
            $pattern = $useRegex ? preg_replace('/(?<!\\\\)~/', '\\~', $query) : preg_quote($query, '~');
            if ($wholeWord) $pattern = '\b(?:' . $pattern . ')\b';
            $pattern = '~' . $pattern . '~u' . ($caseSensitive ? '' : 'i');
            if (@preg_match($pattern, '') === false) {
                throw new Exception("Expressão regular inválida.");
            }

            $splitGlobs = function ($raw) {
                $out = [];
                foreach (preg_split('/[,\n]+/', (string)$raw) as $g) {
                    $g = trim(str_replace('\\', '/', $g));
                    if ($g !== '') $out[] = $g;
                }
                return $out;
            };
            $includes = $splitGlobs($_POST['include'] ?? '');
            $excludes = array_merge(['node_modules', 'vendor', '.git', 'connections'], $splitGlobs($_POST['exclude'] ?? ''));
            // "src" or "src/**" match the folder and everything below it; "*.php" matches by name.
            $globMatch = function ($glob, $relPath) {
                $glob = rtrim($glob, '/');
                if (substr($glob, -3) === '/**') $glob = substr($glob, 0, -3);
                $name = basename($relPath);
                if (strpos($glob, '/') === false && fnmatch($glob, $name)) return true;
                if (fnmatch($glob, $relPath) || fnmatch($glob . '/*', $relPath)) return true;
                foreach (explode('/', $relPath) as $seg) {
                    if (strpos($glob, '/') === false && fnmatch($glob, $seg)) return true;
                }
                return false;
            };

            // Can anything under this folder match an "Incluir" pattern? Lets the walk skip whole folders.
            $canDescend = function ($dirRel) use ($includes) {
                if (!$includes) return true;
                $dirSegs = explode('/', $dirRel);
                foreach ($includes as $g) {
                    if (strpos(rtrim($g, '/'), '/') === false && strpbrk($g, '*?[') !== false) return true; // name pattern: anywhere
                    $gSegs = explode('/', rtrim($g, '/'));
                    if (count($gSegs) === 1) {
                        // A plain name ("src") may be a folder at any depth too.
                        return true;
                    }
                    $ok = true;
                    foreach ($dirSegs as $i => $seg) {
                        if (!isset($gSegs[$i]) || $gSegs[$i] === '**') break;
                        if (!fnmatch($gSegs[$i], $seg)) { $ok = false; break; }
                    }
                    if ($ok) return true;
                }
                return false;
            };

            $replacing = $action === 'files_replace';
            $replacement = (string)($_POST['replacement'] ?? '');
            // Replace only in the files the user saw in the results.
            $onlyFiles = null;
            if ($replacing) {
                $onlyFiles = json_decode((string)($_POST['files'] ?? '[]'), true);
                if (!is_array($onlyFiles) || !$onlyFiles) throw new Exception("Nenhum arquivo para substituir.");
                $onlyFiles = array_flip(array_map('strval', $onlyFiles));
            }

            $maxFiles = 5000; $maxMatches = 2000; $maxSize = 2 * 1024 * 1024;
            $results = []; $matchCount = 0; $scanned = 0; $truncated = false; $replacedFiles = 0; $replacedCount = 0;
            $started = microtime(true);
            $root = rtrim(str_replace('\\', '/', WORKSPACE_ROOT), '/');

            $walk = function ($dir) use (&$walk, &$results, &$matchCount, &$scanned, &$truncated, &$replacedFiles, &$replacedCount,
                                         $root, $includes, $excludes, $globMatch, $pattern, $maxFiles, $maxMatches, $maxSize,
                                         $replacing, $replacement, $onlyFiles, $useRegex, $canDescend) {
                $entries = @scandir($dir);
                if ($entries === false) return;
                foreach ($entries as $entry) {
                    if ($truncated) return;
                    if ($entry === '.' || $entry === '..') continue;
                    $full = $dir . '/' . $entry;
                    if (is_link($full)) continue;
                    $rel = ltrim(substr($full, strlen($root)), '/');
                    $skip = false;
                    foreach ($excludes as $ex) { if ($globMatch($ex, $rel)) { $skip = true; break; } }
                    if ($skip) continue;
                    if (is_dir($full)) { if ($canDescend($rel)) $walk($full); continue; }
                    if ($onlyFiles !== null && !isset($onlyFiles[$rel])) continue;
                    if ($includes) {
                        $ok = false;
                        foreach ($includes as $in) { if ($globMatch($in, $rel)) { $ok = true; break; } }
                        if (!$ok) continue;
                    }
                    if (++$scanned > $maxFiles) { $truncated = true; return; }
                    $size = @filesize($full);
                    if ($size === false || $size > $maxSize) continue;
                    $content = @file_get_contents($full);
                    if ($content === false || strpos(substr($content, 0, 8000), "\0") !== false) continue;
                    if (!preg_match('//u', $content)) continue; // not UTF-8 text

                    if ($replacing) {
                        $count = 0;
                        $rep = $useRegex ? $replacement : str_replace(['\\', '$'], ['\\\\', '\\$'], $replacement);
                        $new = preg_replace($pattern, $rep, $content, -1, $count);
                        if ($new !== null && $count > 0 && $new !== $content) {
                            if (@file_put_contents($full, $new) !== false) { $replacedFiles++; $replacedCount += $count; }
                        }
                        continue;
                    }

                    $lines = preg_split('/\r\n|\n|\r/', $content);
                    $hits = [];
                    foreach ($lines as $i => $line) {
                        if (!preg_match_all($pattern, $line, $m, PREG_OFFSET_CAPTURE)) continue;
                        $ranges = [];
                        foreach ($m[0] as $hit) {
                            if ($hit[0] === '') continue;
                            // Offsets in characters, so the client can highlight them.
                            $ranges[] = [mb_strlen(substr($line, 0, $hit[1]), 'UTF-8'), mb_strlen($hit[0], 'UTF-8')];
                        }
                        if (!$ranges) continue;
                        $text = $line;
                        $shift = 0;
                        if (mb_strlen($text, 'UTF-8') > 300) {
                            $shift = max(0, $ranges[0][0] - 60);
                            $text = mb_substr($text, $shift, 300, 'UTF-8');
                        }
                        $hits[] = ['line' => $i + 1, 'text' => $text, 'ranges' => array_map(function ($r) use ($shift) { return [$r[0] - $shift, $r[1]]; }, $ranges)];
                        $matchCount += count($ranges);
                        if ($matchCount >= $maxMatches) { $truncated = true; break; }
                    }
                    if ($hits) $results[] = ['path' => $rel, 'name' => $entry, 'matches' => $hits];
                }
            };
            $walk($root);

            if ($replacing) {
                echo json_encode(['success' => true, 'files' => $replacedFiles, 'count' => $replacedCount]);
            } else {
                echo json_encode([
                    'success' => true,
                    'results' => $results,
                    'match_count' => $matchCount,
                    'file_count' => count($results),
                    'truncated' => $truncated,
                    'seconds' => round(microtime(true) - $started, 2),
                ]);
            }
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
