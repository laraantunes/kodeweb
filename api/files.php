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
            echo json_encode(['success' => true, 'content' => $content, 'mtime' => filemtime($absPath)]);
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
