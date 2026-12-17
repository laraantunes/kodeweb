<?php
require_once __DIR__ . '/base.php';

try {
    switch ($action) {
        case 'terminal_cmd':
            ob_start();
            $cmd = $_POST['cmd'] ?? '';
            $terminal_id = $_POST['terminal_id'] ?? 'default';
            
            if (!isset($_SESSION['terminal_cwd']) || !is_array($_SESSION['terminal_cwd'])) {
                $_SESSION['terminal_cwd'] = [];
            }
            if (!isset($_SESSION['terminal_cwd'][$terminal_id])) {
                $_SESSION['terminal_cwd'][$terminal_id] = WORKSPACE_ROOT;
            }
            
            if ($cmd === '') {
                ob_end_clean();
                $autocomplete_list = [];
                if (is_dir($_SESSION['terminal_cwd'][$terminal_id])) {
                    $items = @scandir($_SESSION['terminal_cwd'][$terminal_id]);
                    if ($items !== false) {
                        foreach ($items as $item) {
                            if ($item === '.' || $item === '..') continue;
                            $isDir = @is_dir($_SESSION['terminal_cwd'][$terminal_id] . DIRECTORY_SEPARATOR . $item);
                            $autocomplete_list[] = $item . ($isDir ? '/' : '');
                        }
                    }
                }
                echo json_encode(['success' => true, 'output' => '', 'cwd' => $_SESSION['terminal_cwd'][$terminal_id], 'autocomplete_list' => $autocomplete_list]);
                break;
            }
            
            $current_cwd = $_SESSION['terminal_cwd'][$terminal_id];
            $delimiter = "---KODEWEB_PWD_DELIMITER---";
            
            // Build the execution command that outputs the new directory at the end
            $is_win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
            if ($is_win) {
                // Windows cmd.exe chaining
                $full_cmd = "cd /d " . escapeshellarg($current_cwd) . " & " . $cmd . " & echo " . $delimiter . " & cd";
            } else {
                // Unix sh chaining
                $full_cmd = "cd " . escapeshellarg($current_cwd) . " && eval " . escapeshellarg($cmd) . "; echo " . escapeshellarg($delimiter) . "; pwd";
            }
            
            // The session would block other requests while the command runs.
            session_write_close();
            $timeout = 120;
            $output = run_with_timeout($full_cmd, $timeout, $timedOut);
            if (session_status() === PHP_SESSION_NONE) {
                @session_start();
            }
            if ($timedOut) {
                $output .= "\n[KodeWeb] Comando interrompido depois de {$timeout}s. Para comandos interativos ou longos use o Terminal Interativo.";
            }
            $clean_output = $output;
            $new_cwd = $current_cwd;
            
            if (strpos($output, $delimiter) !== false) {
                $parts = explode($delimiter, $output);
                $clean_output = rtrim($parts[0]);
                $new_cwd = trim($parts[1]);
                
                if (is_dir($new_cwd)) {
                    $_SESSION['terminal_cwd'][$terminal_id] = $new_cwd;
                } else {
                    $new_cwd = $current_cwd;
                }
            }
            
            // Convert potentially non-UTF-8 output from Windows CMD to UTF-8
            if (!mb_check_encoding($clean_output, 'UTF-8')) {
                // Windows console programs write in the OEM code page (CP850 in pt-BR)
                $clean_output = mb_convert_encoding($clean_output, 'UTF-8', $is_win ? 'CP850' : 'ISO-8859-1');
            }
            
            // Generate autocomplete list
            $autocomplete_list = [];
            if (is_dir($_SESSION['terminal_cwd'][$terminal_id])) {
                $items = @scandir($_SESSION['terminal_cwd'][$terminal_id]);
                if ($items !== false) {
                    foreach ($items as $item) {
                        if ($item === '.' || $item === '..') continue;
                        $isDir = @is_dir($_SESSION['terminal_cwd'][$terminal_id] . DIRECTORY_SEPARATOR . $item);
                        $autocomplete_list[] = $item . ($isDir ? '/' : '');
                    }
                }
            }
            
            ob_end_clean();
            echo json_encode([
                'success' => true,
                'output' => $clean_output,
                'cwd' => $_SESSION['terminal_cwd'][$terminal_id],
                'autocomplete_list' => $autocomplete_list
            ], JSON_INVALID_UTF8_SUBSTITUTE);
            break;

        case 'terminal_complete':
            $terminal_id = $_POST['terminal_id'] ?? 'default';
            $prefix = (string)($_POST['prefix'] ?? '');

            if (!isset($_SESSION['terminal_cwd']) || !is_array($_SESSION['terminal_cwd'])) {
                $_SESSION['terminal_cwd'] = [];
            }
            $base_cwd = $_SESSION['terminal_cwd'][$terminal_id] ?? WORKSPACE_ROOT;

            $pos_fwd = strrpos($prefix, '/');
            $pos_bwd = strrpos($prefix, '\\');
            $last_sep = false;
            if ($pos_fwd !== false && $pos_bwd !== false) {
                $last_sep = max($pos_fwd, $pos_bwd);
            } elseif ($pos_fwd !== false) {
                $last_sep = $pos_fwd;
            } elseif ($pos_bwd !== false) {
                $last_sep = $pos_bwd;
            }

            if ($last_sep !== false) {
                $dir_prefix = substr($prefix, 0, $last_sep + 1);
                $sep = $prefix[$last_sep];
                $partial = substr($prefix, $last_sep + 1);
            } else {
                $dir_prefix = '';
                $sep = '/';
                $partial = $prefix;
            }

            $is_win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
            if ($dir_prefix === '') {
                $target_dir = $base_cwd;
            } else {
                $expanded = $dir_prefix;
                if (!$is_win && strpos($expanded, '~/') === 0) {
                    $home = getenv('HOME') ?: '';
                    if ($home !== '') {
                        $expanded = rtrim($home, '/') . '/' . substr($expanded, 2);
                    }
                }
                $is_abs = ($expanded[0] === '/' || $expanded[0] === '\\' || ($is_win && preg_match('/^[A-Za-z]:[\\\\\/]/', $expanded)));
                $target_dir = $is_abs
                    ? $expanded
                    : rtrim($base_cwd, '/\\') . DIRECTORY_SEPARATOR . $expanded;
            }

            $real_dir = @realpath($target_dir);
            $matches = [];
            if ($real_dir !== false && is_dir($real_dir)) {
                $items = @scandir($real_dir);
                if ($items !== false) {
                    $show_hidden = ($partial !== '' && $partial[0] === '.');
                    foreach ($items as $item) {
                        if ($item === '.' || $item === '..') continue;
                        if (!$show_hidden && $item[0] === '.') continue;
                        if ($partial !== '' && stripos($item, $partial) !== 0) continue;
                        $is_dir = @is_dir($real_dir . DIRECTORY_SEPARATOR . $item);
                        $matches[] = $item . ($is_dir ? $sep : '');
                    }
                    usort($matches, 'strnatcasecmp');
                }
            }

            echo json_encode([
                'success' => true,
                'dir' => $dir_prefix,
                'matches' => $matches
            ], JSON_INVALID_UTF8_SUBSTITUTE);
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
