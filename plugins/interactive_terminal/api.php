<?php
// plugins/interactive_terminal/api.php - Authenticated plugin API (called via api/plugin.php)
if (!defined('KODEWEB_PLUGIN_API')) exit;

/**
 * Splits a shell-style arguments string into an array of arguments (respects single/double quotes).
 */
$splitArgs = static function (string $str): array {
    $str = trim($str);
    if ($str === '') return [];
    preg_match_all('/"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"|\'([^\']*)\'|(\S+)/', $str, $matches, PREG_SET_ORDER);
    $args = [];
    foreach ($matches as $m) {
        if ($m[1] !== '') {
            $args[] = stripcslashes($m[1]);
        } elseif ($m[2] !== '') {
            $args[] = $m[2];
        } elseif (isset($m[3]) && $m[3] !== '') {
            $args[] = $m[3];
        }
    }
    return $args;
};

$createTicket = static function (array $payload): string {
    $dir = kw_data_dir() . '/ws_tickets';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    foreach (glob($dir . '/*') ?: [] as $old) {
        if (@filemtime($old) < time() - 120) @unlink($old);
    }
    $ticket = bin2hex(random_bytes(32));
    $payload['created'] = time();
    file_put_contents($dir . '/' . hash('sha256', $ticket), json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    return $ticket;
};

if ($action === 'start') {
    $preset = (string)($_POST['preset'] ?? 'shell');
    if (!in_array($preset, ['shell', 'agy', 'claude'], true)) {
        throw new Exception('Preset de terminal inválido.');
    }

    $connectionId = trim((string)($_POST['connection_id'] ?? ''));
    if ($connectionId !== '' && !preg_match('/^[A-Za-z0-9_]{1,64}$/', $connectionId)) {
        throw new Exception('Conexão SSH inválida.');
    }
    if ($connectionId !== '' && $preset !== 'shell') {
        throw new Exception('Antigravity e Claude Code só podem ser abertos em sessões locais.');
    }

    // Resolve cwd safely inside WORKSPACE_ROOT
    $relPath = trim((string)($_POST['path'] ?? ''));
    $cwd = WORKSPACE_ROOT;
    if ($relPath !== '') {
        try {
            $abs = get_absolute_path($relPath);
            if (is_file($abs)) {
                $abs = dirname($abs);
            }
            if (is_dir($abs)) {
                $cwd = $abs;
            }
        } catch (Throwable $e) {
            $cwd = WORKSPACE_ROOT;
        }
    }

    // Resolve command and args from plugin settings
    $command = '';
    $args = [];
    if ($preset === 'agy') {
        $command = trim((string)($plugin_settings['agy_bin'] ?? 'agy'));
        if ($command === '') $command = 'agy';
        $args = $splitArgs((string)($plugin_settings['agy_args'] ?? ''));
    } elseif ($preset === 'claude') {
        $command = trim((string)($plugin_settings['claude_bin'] ?? 'claude'));
        if ($command === '') $command = 'claude';
        $args = $splitArgs((string)($plugin_settings['claude_args'] ?? ''));
    }

    $isWin = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
    $pluginDir = __DIR__;
    $goExe = $pluginDir . DIRECTORY_SEPARATOR . 'pty-server.exe';
    $hasGoExe = $isWin && is_file($goExe);

    if ($isWin && !$hasGoExe && $preset !== 'shell') {
        throw new Exception('O executável pty-server.exe (ConPTY) não foi encontrado em plugins/interactive_terminal/. No Windows, Antigravity e Claude Code precisam do servidor PTY real.');
    }

    $port = 28422;
    $host = '127.0.0.1';

    $running = false;
    $conn = @fsockopen($host, $port, $errno, $errstr, 1);
    if (is_resource($conn)) {
        fclose($conn);
        $running = true;
    }

    if (!$running) {
        $pidFile = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_server.pid';

        if ($isWin) {
            $psQuote = static function ($v) {
                return "'" . str_replace("'", "''", $v) . "'";
            };

            if ($hasGoExe) {
                $psCommand = '$p = Start-Process -FilePath ' . $psQuote($goExe) . ' -WorkingDirectory ' . $psQuote($rootDir) . ' -WindowStyle Hidden -PassThru; $p.Id';
            } else {
                $serverScript = $pluginDir . DIRECTORY_SEPARATOR . 'server.php';
                $phpBin = 'php';
                if (defined('PHP_BINARY') && PHP_BINARY !== '' && strpos(strtolower(PHP_BINARY), 'lsphp') === false && strpos(strtolower(PHP_BINARY), 'php-fpm') === false) {
                    $phpBin = PHP_BINARY;
                }
                $phpArgs = [];
                if (stripos(basename($phpBin), 'frankenphp') === 0) {
                    $sibling = dirname($phpBin) . DIRECTORY_SEPARATOR . 'php.exe';
                    if (is_file($sibling)) {
                        $phpBin = $sibling;
                    } else {
                        $phpArgs[] = 'php-cli';
                    }
                }
                $phpArgs[] = $serverScript;
                $psArgs = implode(',', array_map(static function ($a) use ($psQuote) {
                    return $psQuote('"' . $a . '"');
                }, $phpArgs));
                $psCommand = '$p = Start-Process -FilePath ' . $psQuote($phpBin) . ' -ArgumentList ' . $psArgs . ' -WindowStyle Hidden -PassThru; $p.Id';
            }

            $utf16 = function_exists('mb_convert_encoding')
                ? mb_convert_encoding($psCommand, 'UTF-16LE', 'UTF-8')
                : iconv('UTF-8', 'UTF-16LE', $psCommand);
            $encoded = base64_encode($utf16);
            $pid = trim((string)shell_exec('powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' . $encoded));
            if (ctype_digit($pid)) {
                @file_put_contents($pidFile, $pid);
            }
        } else {
            $disabled = array_map('trim', explode(',', (string)ini_get('disable_functions')));
            if (in_array('shell_exec', $disabled, true)) {
                throw new Exception('A hospedagem bloqueia a função shell_exec. O terminal interativo não pode ser iniciado.');
            }

            $serverScript = $pluginDir . DIRECTORY_SEPARATOR . 'server.php';
            $phpBin = 'php';
            if (defined('PHP_BINARY') && PHP_BINARY !== '' && strpos(strtolower(PHP_BINARY), 'lsphp') === false && strpos(strtolower(PHP_BINARY), 'php-fpm') === false) {
                $phpBin = PHP_BINARY;
            }
            $phpArgs = [];
            if (stripos(basename($phpBin), 'frankenphp') === 0) {
                $sibling = dirname($phpBin) . DIRECTORY_SEPARATOR . 'php';
                if (is_file($sibling)) {
                    $phpBin = $sibling;
                } else {
                    $phpArgs[] = 'php-cli';
                }
            }
            $phpArgs[] = $serverScript;

            $logFile = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_server.log';
            if (!is_writable(dirname($logFile))) {
                throw new Exception('Sem permissão de escrita para gerar log do terminal.');
            }

            $cmd = 'nohup ' . escapeshellarg($phpBin) . ' ' . implode(' ', array_map('escapeshellarg', $phpArgs)) . ' > ' . escapeshellarg($logFile) . ' 2>&1 & echo $!';
            $pid = trim((string)shell_exec($cmd));
            if ($pid === '') {
                throw new Exception('Não foi possível iniciar o processo do terminal em background. Verifique se nohup está disponível.');
            }
            @file_put_contents($pidFile, $pid);
        }

        // Wait up to ~5s for port 28422 to open
        $started = false;
        for ($i = 0; $i < 20; $i++) {
            usleep(250000);
            $probe = @fsockopen($host, $port, $errno, $errstr, 1);
            if (is_resource($probe)) {
                fclose($probe);
                $started = true;
                break;
            }
        }
        if (!$started) {
            throw new Exception('O servidor do terminal não iniciou na porta ' . $port . ($isWin ? '.' : '. Veja data/terminal_server.log.'));
        }
    }

    $ticket = $createTicket([
        'preset' => $preset,
        'cwd' => $cwd,
        'command' => $command,
        'args' => $args,
        'connection_id' => $connectionId,
    ]);

    return [
        'ticket' => $ticket,
        'preset' => $preset,
        'cwd' => $cwd,
        'has_pty' => !$isWin || $hasGoExe,
    ];
}

throw new Exception('Ação desconhecida.');
