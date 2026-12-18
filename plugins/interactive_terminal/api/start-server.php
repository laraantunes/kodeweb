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

require_once dirname(__DIR__) . '/lib.php';
$isWin = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
try {
    $port = kw_iterm_ensure_server($isWin && is_file(dirname(__DIR__) . DIRECTORY_SEPARATOR . 'pty-server.exe'));
} catch (Exception $e) {
    echo json_encode(['success' => false, 'message' => $e->getMessage()]);
    exit;
}
echo json_encode(['success' => true, 'message' => 'Servidor pronto.', 'port' => $port, 'ticket' => kodeweb_ws_ticket()]);
