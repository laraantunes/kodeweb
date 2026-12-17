<?php
require_once __DIR__ . '/base.php';

/**
 * What a plugin declares in "requires:" that this server lacks, as text for the Plugins
 * screen: exec, php-cli, composer, node, npm, git, ext-<extension>.
 */
function kodeweb_missing_requirements(array $requires) {
    $missing = [];
    foreach ($requires as $req) {
        $req = (string)$req;
        if (strpos($req, 'ext-') === 0) {
            if (!extension_loaded(substr($req, 4))) $missing[] = 'extensão PHP ' . substr($req, 4);
        } elseif ($req === 'exec') {
            if (!kw_can_exec()) $missing[] = 'permissão para rodar comandos (exec/proc_open)';
        } elseif ($req === 'php-cli') {
            if (!kw_can_exec()) $missing[] = 'php na linha de comando';
            elseif (kw_php_cli() === 'php' && !kw_has_program('php')) $missing[] = 'php na linha de comando';
        } elseif (in_array($req, ['composer', 'node', 'npm', 'git'], true)) {
            if (!kw_has_program($req)) $missing[] = $req;
        }
    }
    return $missing;
}

try {
    switch ($action) {
        case 'update_kodeweb':
            if (kw_is_desktop()) {
                throw new Exception("No KodeWeb Desktop, as atualizações são feitas pelo instalador do aplicativo.");
            }
            $ch = curl_init('https://api.github.com/repos/laraantunes/kodeweb/releases/latest');
            curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
            curl_setopt($ch, CURLOPT_USERAGENT, 'KodeWeb-Updater');
            curl_setopt($ch, CURLOPT_TIMEOUT, 15);
            $apiResponse = curl_exec($ch);
            $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            
            if (!$apiResponse || $httpCode !== 200) {
                throw new Exception("Falha ao buscar a última versão no GitHub. HTTP: $httpCode");
            }
            
            $releaseData = json_decode($apiResponse, true);
            $assets = $releaseData['assets'] ?? [];
            
            $zipUrl = '';
            foreach ($assets as $asset) {
                if (strpos($asset['name'], 'kodeweb-release.zip') !== false) {
                    $zipUrl = $asset['browser_download_url'];
                    break;
                }
            }
            
            if (empty($zipUrl)) {
                throw new Exception("Nenhum arquivo de build (.zip) encontrado na última versão.");
            }
            
            $tempZip = kw_data_dir() . '/kodeweb-release-temp.zip';
            
            // Usando cURL para baixar o ZIP
            $ch = curl_init($zipUrl);
            $fp = fopen($tempZip, 'w+');
            curl_setopt($ch, CURLOPT_FILE, $fp);
            curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
            curl_setopt($ch, CURLOPT_USERAGENT, 'KodeWeb-Updater');
            curl_setopt($ch, CURLOPT_TIMEOUT, 60); // 60 segundos max para baixar
            curl_exec($ch);
            $curlError = curl_error($ch);
            curl_close($ch);
            fclose($fp);
            
            if ($curlError || filesize($tempZip) < 1024) {
                if (file_exists($tempZip)) unlink($tempZip);
                throw new Exception("Falha ao baixar o arquivo da versão. Erro: $curlError");
            }
            
            $zip = new ZipArchive;
            if ($zip->open($tempZip) !== TRUE) {
                if (file_exists($tempZip)) unlink($tempZip);
                throw new Exception("Falha ao abrir o arquivo .zip da atualização.");
            }

            // The release zip must have the app at its root; never touch local data or keys.
            $names = [];
            $hasConfig = false;
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $name = $zip->getNameIndex($i);
                if ($name === 'config.php') $hasConfig = true;
                if (strpos($name, '..') !== false || $name[0] === '/' || preg_match('#^(data|connections)/#', $name) || in_array($name, ['.env', '.key'], true)) {
                    continue;
                }
                $names[] = $name;
            }
            if (!$hasConfig) {
                $zip->close();
                unlink($tempZip);
                throw new Exception("O .zip da versão não tem o formato esperado; nada foi alterado.");
            }

            // Backup of the current app files, so a bad release can be undone by hand.
            $backupFile = kw_data_dir() . '/backup-' . preg_replace('/[^A-Za-z0-9._-]/', '', $GLOBALS['app_version'] ?? 'old') . '-' . date('Ymd-His') . '.zip';
            $backup = new ZipArchive;
            if ($backup->open($backupFile, ZipArchive::CREATE) === TRUE) {
                $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($rootDir, FilesystemIterator::SKIP_DOTS));
                foreach ($it as $f) {
                    $rel = str_replace('\\', '/', substr($f->getPathname(), strlen($rootDir) + 1));
                    if (preg_match('#^(data|connections|vendor|\.git)/#', $rel) || in_array($rel, ['.env', '.key'], true)) continue;
                    $backup->addFile($f->getPathname(), $rel);
                }
                $backup->close();
            }

            $ok = $zip->extractTo($rootDir, $names);
            $zip->close();
            unlink($tempZip);
            if (!$ok) {
                throw new Exception("Falha ao extrair a atualização. Há um backup em data/.");
            }
            echo json_encode(['success' => true, 'message' => 'Aplicação atualizada para a ' . $releaseData['tag_name']]);
            break;

        case 'get_plugins':
            $plugins_dir = $rootDir . '/plugins';
            $user_settings = kw_user_settings();
            $active_folders = $user_settings['plugins']['active'] ?? [];
            $plugins = [];

            if (is_dir($plugins_dir)) {
                foreach (scandir($plugins_dir) as $folder) {
                    if ($folder === '.' || $folder === '..') continue;
                    $yaml_file = $plugins_dir . '/' . $folder . '/plugin.yaml';
                    if (!file_exists($yaml_file)) continue;
                    try {
                        $plugin_data = \Symfony\Component\Yaml\Yaml::parseFile($yaml_file);
                    } catch (Exception $e) {
                        continue;
                    }
                    $requires = (array)($plugin_data['requires'] ?? []);
                    $plugins[] = [
                        'folder' => $folder,
                        'name' => $plugin_data['name'] ?? $folder,
                        'icon' => $plugin_data['icon'] ?? '',
                        // Optional image icon shipped with the plugin (svg/png/webp, inside its folder).
                        'icon_image' => (function () use ($plugin_data, $plugins_dir, $folder) {
                            $img = str_replace('\\', '/', (string)($plugin_data['icon_image'] ?? ''));
                            if ($img === '' || strpos($img, '..') !== false || !preg_match('/\.(svg|png|webp)$/i', $img)) return '';
                            return is_file($plugins_dir . '/' . $folder . '/' . $img) ? 'plugins/' . rawurlencode($folder) . '/' . implode('/', array_map('rawurlencode', explode('/', ltrim($img, '/')))) : '';
                        })(),
                        'description' => $plugin_data['description'] ?? '',
                        'version' => $plugin_data['version'] ?? '',
                        'creator' => $plugin_data['creator'] ?? '',
                        'notes' => $plugin_data['notes'] ?? '',
                        'missing' => kodeweb_missing_requirements($requires),
                        'active' => in_array($folder, $active_folders)
                    ];
                }
            }
            // Bundled plugins in a fixed order would shuffle; sort by name instead.
            usort($plugins, function ($a, $b) { return strcasecmp($a['name'], $b['name']); });
            echo json_encode(['success' => true, 'plugins' => $plugins]);
            break;

        case 'save_plugins':
            $active_plugins = json_decode($_POST['active_plugins'] ?? '[]', true);
            if (!is_array($active_plugins)) $active_plugins = [];
            $active_plugins = array_values(array_filter($active_plugins, function ($f) use ($rootDir) {
                return is_string($f) && preg_match('/^[a-z0-9_\-]{1,64}$/i', $f) && is_file($rootDir . '/plugins/' . $f . '/plugin.yaml');
            }));
            $user_settings = kw_user_settings();
            if (!isset($user_settings['plugins'])) $user_settings['plugins'] = [];
            $user_settings['plugins']['active'] = $active_plugins;
            kw_save_user_settings($user_settings);
            echo json_encode(['success' => true]);
            break;

        case 'save_plugin_settings':
            $folder = (string)($_POST['plugin'] ?? '');
            if (!preg_match('/^[a-z0-9_\-]{1,64}$/i', $folder) || !is_file($rootDir . '/plugins/' . $folder . '/plugin.yaml')) {
                throw new Exception('Plugin inválido.');
            }
            $raw = (string)($_POST['settings'] ?? '{}');
            if (strlen($raw) > 65536) throw new Exception('Configurações grandes demais.');
            $values = json_decode($raw, true);
            if (!is_array($values)) throw new Exception('Configurações inválidas.');
            $user_settings = kw_user_settings();
            if (!isset($user_settings['plugin_settings']) || !is_array($user_settings['plugin_settings'])) $user_settings['plugin_settings'] = [];
            $user_settings['plugin_settings'][$folder] = $values;
            kw_save_user_settings($user_settings);
            echo json_encode(['success' => true]);
            break;

        case 'save_editor_theme':
            $theme = $_POST['theme'] ?? 'dracula';
            if ($theme === 'darcula') $theme = 'dracula';
            $user_settings_file = kw_data_dir() . '/user-settings.yaml';
            $user_settings = [];
            
            if (file_exists($user_settings_file) && class_exists('Symfony\Component\Yaml\Yaml')) {
                try {
                    $user_settings = \Symfony\Component\Yaml\Yaml::parseFile($user_settings_file) ?: [];
                } catch (Exception $e) {}
            }
            
            if (!isset($user_settings['editor'])) $user_settings['editor'] = [];
            $user_settings['editor']['theme'] = preg_replace('/[^a-z0-9_]/', '', $theme);
            // Editor preferences (sent by the Editor tab of Opções).
            if (isset($_POST['font_size'])) {
                $fonts = ["'Fira Code', monospace", "'JetBrains Mono', monospace", "Consolas, monospace", "'Courier New', monospace", "monospace"];
                $font = $_POST['font_family'] ?? $fonts[0];
                $user_settings['editor']['font_size'] = max(10, min(28, (int)$_POST['font_size']));
                $user_settings['editor']['font_family'] = in_array($font, $fonts, true) ? $font : $fonts[0];
                $user_settings['editor']['tab_size'] = in_array((int)($_POST['tab_size'] ?? 4), [2, 3, 4, 8], true) ? (int)$_POST['tab_size'] : 4;
                $user_settings['editor']['soft_tabs'] = ($_POST['soft_tabs'] ?? '1') === '1';
                $user_settings['editor']['wrap'] = ($_POST['wrap'] ?? '0') === '1';
                $user_settings['editor']['editorconfig'] = ($_POST['editorconfig'] ?? '1') === '1';
                $user_settings['editor']['show_invisibles'] = ($_POST['show_invisibles'] ?? '0') === '1';
            }
            
            kw_save_user_settings($user_settings);
            echo json_encode(['success' => true]);
            break;

        case 'status':
            $auth_file = kw_data_dir() . '/auth.enc';
            $username = kw_is_desktop() ? (get_current_user() ?: 'desktop') : '';
            if (file_exists($auth_file)) {
                $encData = file_get_contents($auth_file);
                $decData = KodeWebEncryption::decrypt($encData);
                if ($decData) {
                    $authData = json_decode($decData, true);
                    $username = $authData['username'] ?? '';
                }
            }

            // System info, active path, and available PDO drivers
                $historyFile = kw_data_dir() . '/workspaces.json';
                $workspace_history = file_exists($historyFile) ? json_decode(file_get_contents($historyFile), true) : [];
                if (!is_array($workspace_history)) $workspace_history = [];

                echo json_encode([
                    'success' => true,
                    'workspace_root' => WORKSPACE_ROOT,
                    'terminal_cwd' => (isset($_SESSION['terminal_cwd']) && is_array($_SESSION['terminal_cwd'])) ? ($_SESSION['terminal_cwd']['default'] ?? WORKSPACE_ROOT) : ($_SESSION['terminal_cwd'] ?? WORKSPACE_ROOT),
                    'php_version' => PHP_VERSION,
                    'os' => PHP_OS,
                    'pdo_drivers' => PDO::getAvailableDrivers(),
                    'local_env' => (isset($GLOBALS['local']) ? $GLOBALS['local'] : false),
                    'workspace_path' => (isset($GLOBALS['env']['WORKSPACE_PATH']) ? $GLOBALS['env']['WORKSPACE_PATH'] : ''),
                    'workspace_history' => $workspace_history,
                    'username' => $username,
                    'is_desktop' => kw_is_desktop(),
                ]);
                break;

        case 'update_env':
            $isLocal = isset($_POST['local_env']) && $_POST['local_env'] === 'true';
            // Forward slashes and no quotes/newlines: the value goes into .env, read by parse_ini_file().
            $workspacePath = str_replace(['\\', '"', "\r", "\n"], ['/', '', '', ''], trim($_POST['workspace_path'] ?? ''));
            if ($workspacePath !== '' && !is_dir($workspacePath)) {
                throw new Exception("A pasta '$workspacePath' não existe no servidor.");
            }
            $env_file = kw_env_file();
            $envContent = "";
            if (file_exists($env_file)) {
                $envContent = file_get_contents($env_file);
                // Remove existing LOCAL_ENV and WORKSPACE_PATH
                $envContent = preg_replace('/^LOCAL_ENV=.*\n?/m', '', $envContent);
                $envContent = preg_replace('/^WORKSPACE_PATH=.*\n?/m', '', $envContent);
            }
            $envContent = trim($envContent) . "\nLOCAL_ENV=" . ($isLocal ? '1' : '0') . "\n";
            if (!empty($workspacePath)) {
                $envContent .= 'WORKSPACE_PATH="' . $workspacePath . "\"\n";
                
                // Update history
                $historyFile = kw_data_dir() . '/workspaces.json';
                $history = file_exists($historyFile) ? json_decode(file_get_contents($historyFile), true) : [];
                if (!is_array($history)) $history = [];
                $history = array_values(array_unique(array_merge([$workspacePath], $history)));
                $history = array_slice($history, 0, 10);
                file_put_contents($historyFile, json_encode($history));
            }
            file_put_contents($env_file, trim($envContent) . "\n");
            echo json_encode(['success' => true]);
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
