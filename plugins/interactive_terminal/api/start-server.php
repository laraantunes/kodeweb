<?php
header('Content-Type: application/json');

// Only a logged-in user may start the server or get a connection ticket.
define('IS_API', true);
require_once dirname(__DIR__, 3) . '/auth.php';

/**
 * One-time ticket for the WebSocket: the server accepts a connection only with a
 * ticket created here by a logged-in session, valid for 60 seconds and used once.
 */
function kodeweb_ws_ticket() {
    $dir = kw_data_dir() . '/ws_tickets';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    foreach (glob($dir . '/*') ?: [] as $old) {
        if (filemtime($old) < time() - 120) @unlink($old);
    }
    $ticket = bin2hex(random_bytes(32));
    file_put_contents($dir . '/' . hash('sha256', $ticket), (string)time());
    return $ticket;
}
session_write_close();

$port = 28422;
$host = '127.0.0.1';

// Check if port is open
$connection = @fsockopen($host, $port, $errno, $errstr, 1);

if (is_resource($connection)) {
    fclose($connection);
    echo json_encode(['success' => true, 'message' => 'Server is already running.', 'ticket' => kodeweb_ws_ticket()]);
    exit;
}

$serverScript = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'server.php';

$is_win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';

// Força o uso do php CLI puro na hospedagem em vez do php-fpm/lsphp web
$php_bin = 'php';
if (defined('PHP_BINARY') && PHP_BINARY !== '' && strpos(strtolower(PHP_BINARY), 'lsphp') === false && strpos(strtolower(PHP_BINARY), 'php-fpm') === false) {
    $php_bin = PHP_BINARY;
}

// FrankenPHP (KodeWeb Desktop): PHP_BINARY is frankenphp itself. Use the php CLI shipped
// next to it (Windows zip), otherwise frankenphp's own "php-cli" command (Linux/macOS).
$php_args = [];
if (stripos(basename($php_bin), 'frankenphp') === 0) {
    $sibling = dirname($php_bin) . DIRECTORY_SEPARATOR . ($is_win ? 'php.exe' : 'php');
    if (is_file($sibling)) {
        $php_bin = $sibling;
    } else {
        $php_args[] = 'php-cli';
    }
}
$php_args[] = $serverScript;

// The desktop app stops the server when it quits, by this pid.
$pidFile = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_server.pid';

if ($is_win) {
    $goExe = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'pty-server.exe';
    // Escapar do Job Object do Apache usando PowerShell Start-Process.
    // Encoded command: paths may have spaces or quotes ("KodeWeb IDE" install folder).
    $psQuote = function ($v) { return "'" . str_replace("'", "''", $v) . "'"; };
    if (is_file($goExe)) {
        $psCommand = '$p = Start-Process -FilePath ' . $psQuote($goExe) . ' -WorkingDirectory ' . $psQuote(dirname(__DIR__, 3)) . ' -WindowStyle Hidden -PassThru; $p.Id';
    } else {
        $psArgs = implode(',', array_map(function ($a) use ($psQuote) { return $psQuote('"' . $a . '"'); }, $php_args));
        $psCommand = '$p = Start-Process -FilePath ' . $psQuote($php_bin) . ' -ArgumentList ' . $psArgs . ' -WindowStyle Hidden -PassThru; $p.Id';
    }
    $utf16 = function_exists('mb_convert_encoding') ? mb_convert_encoding($psCommand, 'UTF-16LE', 'UTF-8') : iconv('UTF-8', 'UTF-16LE', $psCommand);
    $encoded = base64_encode($utf16);
    $pid = trim((string)shell_exec('powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' . $encoded));
    if (ctype_digit($pid)) {
        @file_put_contents($pidFile, $pid);
    }
} else {
    // Check if shell_exec is available
    $disabled = explode(',', ini_get('disable_functions'));
    $disabled = array_map('trim', $disabled);
    
    if (in_array('shell_exec', $disabled)) {
        echo json_encode(['success' => false, 'message' => 'A hospedagem bloqueia a função shell_exec. O terminal interativo não pode ser iniciado.']);
        exit;
    }

    // Log in data/ (blocked from the web), not in the plugin folder.
    $logFile = kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_server.log';
    
    // Check if we can write to the directory
    if (!is_writable(dirname($logFile))) {
        echo json_encode(['success' => false, 'message' => 'Sem permissão de escrita para gerar log.']);
        exit;
    }
    
    $cmd = 'nohup ' . escapeshellarg($php_bin) . ' ' . implode(' ', array_map('escapeshellarg', $php_args)) . ' > ' . escapeshellarg($logFile) . ' 2>&1 & echo $!';
    $pid = shell_exec($cmd);
    
    if (empty(trim($pid))) {
        echo json_encode(['success' => false, 'message' => 'shell_exec rodou mas não conseguiu iniciar o processo em background. Verifique se nohup está disponível.']);
        exit;
    }
    @file_put_contents($pidFile, trim($pid));
}

// Wait for the port to open (up to ~5s) instead of reporting success blindly.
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
    echo json_encode(['success' => false, 'message' => 'O servidor do terminal não iniciou na porta ' . $port . ($is_win ? '.' : '. Veja data/terminal_server.log.')]);
    exit;
}

echo json_encode(['success' => true, 'message' => 'Servidor iniciado.', 'ticket' => kodeweb_ws_ticket()]);
