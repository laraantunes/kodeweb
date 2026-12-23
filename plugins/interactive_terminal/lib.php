<?php
if (!defined('KODEWEB_PLUGIN_API') && !defined('IS_API')) exit;
// plugins/interactive_terminal/lib.php - starts (or finds) this installation's terminal server.
//
// Several KodeWeb installs can run on one computer (XAMPP + KodeWeb Desktop, two folders...).
// Each one has an id in data/terminal_instance, and its server answers GET /kw-instance with
// it. A port held by another install's server is skipped instead of being reused, because
// that server reads tickets from its own data folder and would refuse ours.

const KW_ITERM_FIRST_PORT = 28422;
const KW_ITERM_PORT_COUNT = 10;

/** This installation's id (created on first use). */
function kw_iterm_instance_id(): string {
    $file = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_instance';
    $id = is_file($file) ? trim((string)@file_get_contents($file)) : '';
    if (!preg_match('/^[a-f0-9]{32}$/', $id)) {
        $id = bin2hex(random_bytes(16));
        @file_put_contents($file, $id, LOCK_EX);
    }
    return $id;
}

/**
 * What is listening on 127.0.0.1:$port: 'free', 'go' or 'php' (this install's server, by kind)
 * or 'other' (another install's server, an older server without /kw-instance, any other program).
 */
function kw_iterm_probe(int $port, string $instanceId): string {
    // Local connections are accepted at once; Windows would spend the whole timeout on each free port.
    $conn = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.25);
    if (!is_resource($conn)) return 'free';
    stream_set_timeout($conn, 2);
    fwrite($conn, "GET /kw-instance HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nConnection: close\r\n\r\n");
    $response = '';
    while (!feof($conn) && strlen($response) < 4096) {
        $chunk = fread($conn, 1024);
        if ($chunk === false || $chunk === '') {
            $meta = stream_get_meta_data($conn);
            if (!empty($meta['timed_out'])) break;
        }
        $response .= (string)$chunk;
        if (preg_match('/kw-instance:' . $instanceId . ' (go|php)/', $response)) break;
    }
    fclose($conn);
    return preg_match('/kw-instance:' . $instanceId . ' (go|php)/', $response, $m) ? $m[1] : 'other';
}

/**
 * PHP CLI binary and arguments for server.php. PHP_BINARY alone is not enough: under Apache on
 * Windows (XAMPP) it is httpd.exe, which would stay open without ever listening on the port.
 */
function kw_iterm_php_command(bool $isWin): array {
    $server = __DIR__ . DIRECTORY_SEPARATOR . 'server.php';
    $binary = defined('PHP_BINARY') ? (string)PHP_BINARY : '';
    $phpBin = 'php';
    if (function_exists('kw_php_cli')) {
        $phpBin = kw_php_cli();
    } elseif (preg_match('/^php[\d.]*(\.exe)?$/i', basename($binary))) {
        $phpBin = $binary;
    }
    // FrankenPHP (the desktop app) without a php binary next to it runs scripts by itself.
    if ($phpBin === 'php' && stripos(basename($binary), 'frankenphp') === 0) {
        return [$binary, ['php-cli', $server]];
    }
    return [$phpBin, [$server]];
}

/** Stops a server that was started but never answered, so failed attempts do not pile up. */
function kw_iterm_stop_server(int $pid): void {
    if ($pid <= 0) return;
    if (strtoupper(substr(PHP_OS, 0, 3)) === 'WIN') {
        @shell_exec('taskkill /F /PID ' . $pid . ' 2>NUL');
    } else {
        @shell_exec('kill ' . $pid . ' 2>/dev/null');
    }
}

/** Starts this install's server on $port in the background, records its pid and returns it (0 if unknown). */
function kw_iterm_start_server(int $port, bool $useGo): int {
    $isWin = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
    // The desktop app stops the server when it quits, by this pid.
    $pidFile = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_server.pid';

    if ($isWin) {
        // Start-Process escapes Apache's Job Object. Encoded command: install paths may have
        // spaces or quotes ("KodeWeb IDE").
        $psQuote = static function ($v) { return "'" . str_replace("'", "''", (string)$v) . "'"; };
        if ($useGo) {
            $file = __DIR__ . DIRECTORY_SEPARATOR . 'pty-server.exe';
            $args = ['--port', (string)$port];
        } else {
            [$file, $args] = kw_iterm_php_command(true);
            $args[] = (string)$port;
        }
        $psArgs = implode(',', array_map(static function ($a) use ($psQuote) { return $psQuote('"' . $a . '"'); }, $args));
        $psCommand = '$p = Start-Process -FilePath ' . $psQuote($file) . ' -ArgumentList ' . $psArgs
            . ' -WorkingDirectory ' . $psQuote(dirname(__DIR__, 2)) . ' -WindowStyle Hidden -PassThru; $p.Id';
        $utf16 = function_exists('mb_convert_encoding') ? mb_convert_encoding($psCommand, 'UTF-16LE', 'UTF-8') : iconv('UTF-8', 'UTF-16LE', $psCommand);
        $pid = trim((string)shell_exec('powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' . base64_encode($utf16)));
        if (!ctype_digit($pid)) return 0;
        @file_put_contents($pidFile, $pid);
        return (int)$pid;
    }

    $disabled = array_map('trim', explode(',', (string)ini_get('disable_functions')));
    if (in_array('shell_exec', $disabled, true)) {
        throw new Exception('A hospedagem bloqueia a função shell_exec. O terminal interativo não pode ser iniciado.');
    }
    $logFile = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_server.log';
    if (!is_writable(dirname($logFile))) {
        throw new Exception('Sem permissão de escrita para gerar log do terminal.');
    }
    [$phpBin, $args] = kw_iterm_php_command(false);
    $args[] = (string)$port;
    $cmd = 'nohup ' . escapeshellarg($phpBin) . ' ' . implode(' ', array_map('escapeshellarg', $args))
        . ' > ' . escapeshellarg($logFile) . ' 2>&1 & echo $!';
    $pid = trim((string)shell_exec($cmd));
    if ($pid === '') {
        throw new Exception('Não foi possível iniciar o processo do terminal em background. Verifique se nohup está disponível.');
    }
    @file_put_contents($pidFile, $pid);
    return (int)$pid;
}

/**
 * Returns the port of this install's running terminal server, starting one if needed.
 * The last port used is tried first; ports held by other installs are skipped.
 */
function kw_iterm_ensure_server(bool $useGo): int {
    $instanceId = kw_iterm_instance_id();
    $portFile = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_port';
    $last = (int)trim((string)@file_get_contents($portFile));

    $ports = range(KW_ITERM_FIRST_PORT, KW_ITERM_FIRST_PORT + KW_ITERM_PORT_COUNT - 1);
    if (in_array($last, $ports, true)) {
        $ports = array_values(array_unique(array_merge([$last], $ports)));
    }

    // With pty-server.exe, a PHP server left from before it was installed is skipped:
    // Antigravity and Claude Code need the real PTY.
    $want = $useGo ? ['go'] : ['go', 'php'];
    $free = null;
    foreach ($ports as $port) {
        $state = kw_iterm_probe($port, $instanceId);
        if (in_array($state, $want, true)) {
            if ($port !== $last) @file_put_contents($portFile, (string)$port);
            return $port;
        }
        if ($state === 'free' && $free === null) $free = $port;
        // Keep looking: our server may already be on a later port.
    }
    if ($free === null) {
        throw new Exception('As portas ' . KW_ITERM_FIRST_PORT . '–' . (KW_ITERM_FIRST_PORT + KW_ITERM_PORT_COUNT - 1) . ' estão ocupadas por outros programas.');
    }

    $pid = kw_iterm_start_server($free, $useGo);
    for ($i = 0; $i < 20; $i++) {
        usleep(250000);
        if (in_array(kw_iterm_probe($free, $instanceId), $want, true)) {
            @file_put_contents($portFile, (string)$free);
            return $free;
        }
    }
    kw_iterm_stop_server($pid);
    $isWin = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
    throw new Exception('O servidor do terminal não iniciou na porta ' . $free . ($isWin ? '.' : '. Veja data/terminal_server.log.'));
}
