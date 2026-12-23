<?php
require_once __DIR__ . '/base.php';
require_once __DIR__ . '/remote_fs.php';

try {
    switch ($action) {
        case 'ftp_connections_list':
            $connections_dir = kw_connections_dir();
            if (!is_dir($connections_dir)) {
                mkdir($connections_dir, 0700, true);
            }
            
            $connections = [];
            $files = glob($connections_dir . '/*.enc');
            foreach ($files as $file) {
                $encryptedData = file_get_contents($file);
                $decryptedData = KodeWebEncryption::decrypt($encryptedData);
                if ($decryptedData) {
                    $data = json_decode($decryptedData, true);
                    if ($data && isset($data['type']) && $data['type'] === 'ftp') {
                        $data['has_password'] = !empty($data['password']);
                        unset($data['password']);
                        $connections[] = $data;
                    }
                }
            }
            
            echo json_encode(['success' => true, 'connections' => $connections]);
            break;

        case 'ftp_connection_save':
            $id = $_POST['id'] ?? '';
            $name = $_POST['name'] ?? '';
            $host = $_POST['host'] ?? '';
            $protocol = ($_POST['protocol'] ?? 'ftp') === 'sftp' ? 'sftp' : 'ftp';
            $encryption = in_array($_POST['encryption'] ?? '', ['tls', 'none'], true) ? $_POST['encryption'] : null;
            $port = $_POST['port'] ?? '';
            if ($port === '') $port = $protocol === 'sftp' ? '22' : '21';
            $username = $_POST['username'] ?? '';
            $password = $_POST['password'] ?? '';
            
            if (empty($name) || empty($host)) {
                throw new Exception("Nome e Host são obrigatórios.");
            }
            
            if (empty($id)) {
                $id = uniqid('ftp_conn_');
            } else {
                if ($password === '********') {
                    $existingFile = connection_file($id);
                    if (file_exists($existingFile)) {
                        $encData = file_get_contents($existingFile);
                        $decData = KodeWebEncryption::decrypt($encData);
                        if ($decData) {
                            $oldConn = json_decode($decData, true);
                            $password = $oldConn['password'] ?? '';
                        }
                    }
                }
            }
            
            $connectionData = [
                'id' => $id,
                'type' => 'ftp',
                'protocol' => $protocol,
                'name' => $name,
                'host' => $host,
                'port' => $port,
                'username' => $username,
                'password' => $password
            ];
            if ($protocol === 'ftp' && $encryption !== null) {
                $connectionData['encryption'] = $encryption;
            }
            
            $connections_dir = kw_connections_dir();
            if (!is_dir($connections_dir)) {
                mkdir($connections_dir, 0700, true);
            }
            
            $jsonString = json_encode($connectionData);
            $encrypted = KodeWebEncryption::encrypt($jsonString);
            
            if (file_put_contents(connection_file($id), $encrypted) === false) {
                throw new Exception("Erro ao salvar arquivo de conexão FTP.");
            }
            
            echo json_encode(['success' => true, 'id' => $id]);
            break;

        case 'ftp_connection_delete':
            $id = $_POST['id'] ?? '';
            if (empty($id)) {
                throw new Exception("ID de conexão inválido.");
            }
            $file = connection_file($id);
            if (file_exists($file)) {
                unlink($file);
            }
            echo json_encode(['success' => true]);
            break;

        case 'ftp_test':
            $protocol = ($_POST['protocol'] ?? 'ftp') === 'sftp' ? 'sftp' : 'ftp';
            $password = $_POST['password'] ?? '';
            // Editing a saved connection: "********" means "the saved password".
            if ($password === '********' && !empty($_POST['id'])) {
                $saved = get_ftp_connection($_POST['id']);
                $password = $saved['password'] ?? '';
            }
            $fs = connect_remote_fs([
                'protocol' => $protocol,
                'encryption' => in_array($_POST['encryption'] ?? '', ['tls', 'none'], true) ? $_POST['encryption'] : null,
                'host' => $_POST['host'] ?? '',
                'port' => $_POST['port'] ?? '',
                'username' => $_POST['username'] ?? '',
                'password' => $password,
            ]);
            $fs->close();
            echo json_encode(['success' => true]);
            break;

        case 'ftp_list':
            $connection_id = $_GET['connection_id'] ?? $_POST['connection_id'] ?? '';
            $path = $_GET['path'] ?? $_POST['path'] ?? '/';
            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $items = [];
            foreach ($fs->listDir($path) as $entry) {
                $items[] = $entry + ['path' => rtrim($path, '/') . '/' . $entry['name']];
            }
            usort($items, function($a, $b) {
                if ($a['is_dir'] && !$b['is_dir']) return -1;
                if (!$a['is_dir'] && $b['is_dir']) return 1;
                return strcasecmp($a['name'], $b['name']);
            });
            $fs->close();
            echo json_encode(['success' => true, 'items' => $items]);
            break;

        case 'ftp_file_read':
            $connection_id = $_POST['connection_id'] ?? '';
            $path = $_POST['path'] ?? '';
            if (empty($path)) throw new Exception("Caminho não especificado.");

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $tempFile = tempnam(sys_get_temp_dir(), 'ftp_');
            $ok = $fs->download($path, $tempFile);
            $fs->close();
            if (!$ok) {
                @unlink($tempFile);
                throw new Exception("Erro ao baixar arquivo do servidor.");
            }
            $content = file_get_contents($tempFile);
            $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
            if (in_array($ext, ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico'])) {
                $mime = mime_content_type($tempFile) ?: 'image/jpeg';
                $content = 'data:' . $mime . ';base64,' . base64_encode($content);
            }
            unlink($tempFile);
            echo json_encode(['success' => true, 'content' => $content]);
            break;

        case 'ftp_file_serve':
            $connection_id = $_GET['connection_id'] ?? $_POST['connection_id'] ?? '';
            $path = $_GET['path'] ?? $_POST['path'] ?? '';
            if (empty($connection_id) || empty($path)) {
                http_response_code(400);
                exit("Conexão e caminho são obrigatórios.");
            }

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $tempFile = tempnam(sys_get_temp_dir(), 'ftp_');
            $ok = $fs->download($path, $tempFile);
            $fs->close();
            if (!$ok || !file_exists($tempFile)) {
                @unlink($tempFile);
                http_response_code(404);
                exit("Erro ao baixar arquivo do servidor.");
            }

            $mimeType = @mime_content_type($tempFile) ?: 'application/octet-stream';
            $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
            $mimes = [
                'svg' => 'image/svg+xml',
                'png' => 'image/png',
                'jpg' => 'image/jpeg',
                'jpeg' => 'image/jpeg',
                'gif' => 'image/gif',
                'webp' => 'image/webp',
                'ico' => 'image/x-icon',
                'bmp' => 'image/bmp',
                'pdf' => 'application/pdf',
            ];
            if (isset($mimes[$ext])) {
                $mimeType = $mimes[$ext];
            }

            header('Content-Type: ' . $mimeType);
            header('Content-Length: ' . filesize($tempFile));
            header('X-Content-Type-Options: nosniff');
            if (in_array($ext, ['svg', 'html', 'htm', 'xhtml', 'xml'], true) || stripos($mimeType, 'html') !== false) {
                header("Content-Security-Policy: sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
            }
            readfile($tempFile);
            @unlink($tempFile);
            exit;

        case 'ftp_file_save':
            $connection_id = $_POST['connection_id'] ?? '';
            $path = $_POST['path'] ?? '';
            $content = $_POST['content'] ?? '';
            if (empty($path)) throw new Exception("Caminho não especificado.");

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $tempFile = tempnam(sys_get_temp_dir(), 'ftp_');
            file_put_contents($tempFile, $content);
            $ok = $fs->upload($path, $tempFile);
            unlink($tempFile);
            $fs->close();
            if (!$ok) throw new Exception("Erro ao salvar arquivo no servidor.");
            echo json_encode(['success' => true]);
            break;

        case 'ftp_transfer_batch_local':
            $connection_id = $_POST['connection_id'] ?? '';
            $files = json_decode($_POST['files'] ?? '[]', true);
            if (!is_array($files)) throw new Exception("Formato de arquivos inválido.");

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $createdDirs = [];
            $results = [];
            foreach ($files as $file) {
                $local_path = $file['local_path'] ?? '';
                $ftp_path = $file['ftp_path'] ?? '';
                $absLocalPath = get_absolute_path($local_path);
                if (!file_exists($absLocalPath) || is_dir($absLocalPath)) {
                    $results[] = ['file' => $local_path, 'success' => false, 'error' => 'Not found or is dir'];
                    continue;
                }
                $dir = dirname($ftp_path);
                if ($dir !== '.' && $dir !== '') remote_mkdir_p($fs, $dir, $createdDirs);
                $results[] = ['file' => $local_path, 'success' => (bool)$fs->upload($ftp_path, $absLocalPath)];
            }
            $fs->close();
            echo json_encode(['success' => true, 'results' => $results]);
            break;

        case 'ftp_transfer_local':
            $connection_id = $_POST['connection_id'] ?? '';
            $local_path = $_POST['local_path'] ?? '';
            $ftp_path = $_POST['ftp_path'] ?? '';
            if (empty($local_path) || empty($ftp_path)) throw new Exception("Caminho local e remoto são obrigatórios.");

            $absLocalPath = get_absolute_path($local_path);
            if (!file_exists($absLocalPath)) throw new Exception("Arquivo local não encontrado.");
            if (is_dir($absLocalPath)) throw new Exception("A transferência deve ser arquivo por arquivo.");

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $dir = dirname($ftp_path);
            if ($dir !== '.' && $dir !== '') remote_mkdir_p($fs, $dir);
            $ok = $fs->upload($ftp_path, $absLocalPath);
            $fs->close();
            if (!$ok) {
                $err = error_get_last();
                throw new Exception("Erro ao enviar arquivo para o servidor: " . ($err ? $err['message'] : 'Erro desconhecido'));
            }
            echo json_encode(['success' => true]);
            break;

        case 'ftp_transfer_batch_remote':
            $connection_id = $_POST['connection_id'] ?? '';
            $files = json_decode($_POST['files'] ?? '[]', true);
            if (!is_array($files)) throw new Exception("Formato de arquivos inválido.");

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $results = [];
            foreach ($files as $file) {
                $ftp_path = $file['ftp_path'] ?? '';
                $local_path = $file['local_path'] ?? '';
                $absLocalPath = get_item_path($local_path);
                $dir = dirname($absLocalPath);
                if (!is_dir($dir)) mkdir($dir, 0777, true);
                $results[] = ['file' => $local_path, 'success' => (bool)$fs->download($ftp_path, $absLocalPath)];
            }
            $fs->close();
            echo json_encode(['success' => true, 'results' => $results]);
            break;

        case 'ftp_transfer_remote':
            $connection_id = $_POST['connection_id'] ?? '';
            $ftp_path = $_POST['ftp_path'] ?? '';
            $local_path = $_POST['local_path'] ?? '';
            if (empty($local_path) || empty($ftp_path)) throw new Exception("Caminho local e remoto são obrigatórios.");

            $absLocalPath = get_item_path($local_path);
            $dir = dirname($absLocalPath);
            if (!is_dir($dir)) mkdir($dir, 0777, true);

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $ok = $fs->download($ftp_path, $absLocalPath);
            $fs->close();
            if (!$ok) throw new Exception("Erro ao baixar arquivo do servidor.");
            echo json_encode(['success' => true]);
            break;

        case 'ftp_list_recursive':
            $connection_id = $_POST['connection_id'] ?? '';
            $base_path = $_POST['path'] ?? '/';
            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $items = [];
            $scan = function($dir) use (&$scan, &$items, $fs, $base_path) {
                foreach ($fs->listDir($dir) as $item) {
                    $fullPath = rtrim($dir, '/') . '/' . ltrim($item['name'], '/');
                    if ($item['is_dir']) {
                        $scan($fullPath);
                    } else {
                        $items[] = ['name' => $item['name'], 'path' => ltrim(substr($fullPath, strlen(rtrim($base_path, '/'))), '/')];
                    }
                }
            };
            $isFile = $fs->isFile($base_path);
            if ($isFile) {
                $items[] = ['name' => basename($base_path), 'path' => basename($base_path)];
            } else {
                $scan($base_path);
            }
            $fs->close();
            echo json_encode(['success' => true, 'files' => $items, 'is_file' => $isFile]);
            break;

        case 'ftp_mkdir':
            $connection_id = $_POST['connection_id'] ?? '';
            $path = $_POST['path'] ?? '';
            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $ok = $fs->mkdir($path);
            $fs->close();
            if (!$ok) throw new Exception("Erro ao criar diretório.");
            echo json_encode(['success' => true]);
            break;

        case 'ftp_delete':
            $connection_id = $_POST['connection_id'] ?? '';
            $path = $_POST['path'] ?? '';
            $is_dir = isset($_POST['is_dir']) && $_POST['is_dir'] === 'true';
            if (trim($path, '/') === '') throw new Exception("Não é possível excluir a raiz do servidor.");
            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            if ($is_dir) {
                $delete_recursive = function($dirPath) use (&$delete_recursive, $fs) {
                    foreach ($fs->listDir($dirPath) as $item) {
                        $fullPath = rtrim($dirPath, '/') . '/' . ltrim($item['name'], '/');
                        if ($item['is_dir']) $delete_recursive($fullPath);
                        else $fs->deleteFile($fullPath);
                    }
                    return $fs->removeDir($dirPath);
                };
                $success = $delete_recursive($path);
            } else {
                $success = $fs->deleteFile($path);
            }
            $fs->close();
            if (!$success) {
                $err = error_get_last();
                throw new Exception("Erro ao deletar: " . ($err ? $err['message'] : 'Erro desconhecido'));
            }
            echo json_encode(['success' => true]);
            break;

        case 'ftp_delete_batch':
            $connection_id = $_POST['connection_id'] ?? '';
            $items = json_decode($_POST['items'] ?? '[]', true);
            if (!is_array($items) || empty($items)) {
                throw new Exception("Nenhum item selecionado para excluir.");
            }

            // Sort shortest path first so parent directories are processed before children
            usort($items, function($a, $b) {
                return strlen((string)($a['path'] ?? '')) <=> strlen((string)($b['path'] ?? ''));
            });

            $filtered = [];
            $selectedDirs = [];
            foreach ($items as $item) {
                // Remote path as it is: "\" is a valid name there, and "/site/\" must never become "/site".
                $p = '/' . trim((string)($item['path'] ?? ''), '/');
                if ($p === '/') continue;
                $skip = false;
                foreach ($selectedDirs as $d) {
                    if (strpos($p, $d . '/') === 0) {
                        $skip = true;
                        break;
                    }
                }
                if ($skip) continue;
                $isDir = !empty($item['is_dir']);
                if ($isDir) $selectedDirs[] = $p;
                $filtered[] = ['path' => $p, 'is_dir' => $isDir];
            }

            if (empty($filtered)) {
                throw new Exception("Nenhum item válido para excluir.");
            }

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $delete_recursive = function($dirPath) use (&$delete_recursive, $fs) {
                foreach ($fs->listDir($dirPath) as $entry) {
                    $fullPath = rtrim($dirPath, '/') . '/' . ltrim($entry['name'], '/');
                    if ($entry['is_dir']) $delete_recursive($fullPath);
                    else $fs->deleteFile($fullPath);
                }
                return $fs->removeDir($dirPath);
            };

            $deleted = 0;
            $errors = [];
            foreach ($filtered as $item) {
                try {
                    $ok = $item['is_dir'] ? $delete_recursive($item['path']) : $fs->deleteFile($item['path']);
                    if ($ok) {
                        $deleted++;
                    } else {
                        $errors[] = $item['path'];
                    }
                } catch (Exception $ex) {
                    $errors[] = $item['path'] . ': ' . $ex->getMessage();
                }
            }
            $fs->close();

            echo json_encode([
                'success' => $deleted > 0 || empty($errors),
                'deleted' => $deleted,
                'errors' => $errors,
                'message' => !empty($errors) ? 'Falha ao excluir alguns itens.' : null
            ]);
            break;

        case 'ftp_rename':
            $connection_id = $_POST['connection_id'] ?? '';
            $old_path = $_POST['old_path'] ?? '';
            $new_path = $_POST['new_path'] ?? '';
            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $ok = $fs->rename($old_path, $new_path);
            $fs->close();
            if (!$ok) throw new Exception("Erro ao renomear.");
            echo json_encode(['success' => true]);
            break;

        case 'ftp_file_upload':
            $connection_id = $_POST['connection_id'] ?? '';
            $target_dir = $_POST['target_dir'] ?? '/';
            if (empty($_FILES['files'])) throw new Exception("Nenhum arquivo enviado.");

            $fs = connect_remote_fs(get_ftp_connection($connection_id));
            $files = $_FILES['files'];
            $successCount = 0;
            $errors = [];
            $createdDirs = [];
            $isMultiple = is_array($files['name']);
            $count = $isMultiple ? count($files['name']) : 1;
            for ($i = 0; $i < $count; $i++) {
                $name = $isMultiple ? $files['name'][$i] : $files['name'];
                $tmpPath = $isMultiple ? $files['tmp_name'][$i] : $files['tmp_name'];
                $error = $isMultiple ? $files['error'][$i] : $files['error'];
                if ($error !== UPLOAD_ERR_OK) continue;
                $relPath = $isMultiple && isset($_POST['paths'][$i]) ? $_POST['paths'][$i] : $name;
                $fullFtpPath = rtrim($target_dir, '/') . '/' . ltrim($relPath, '/');
                if (dirname($relPath) !== '.' && dirname($relPath) !== '') {
                    remote_mkdir_p($fs, dirname($fullFtpPath), $createdDirs);
                }
                if ($fs->upload($fullFtpPath, $tmpPath)) {
                    $successCount++;
                } else {
                    $err = error_get_last();
                    $errors[] = "Erro ao enviar $name: " . ($err ? $err['message'] : 'Erro desconhecido');
                }
            }
            $fs->close();
            echo json_encode(['success' => true, 'uploaded' => $successCount, 'errors' => $errors]);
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
