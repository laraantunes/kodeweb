<?php
// session.php - Centralized session configuration

require_once __DIR__ . '/config.php';

$session_path = kw_data_dir() . '/sessions';
if (!is_dir($session_path)) {
    @mkdir($session_path, 0700, true);
}
session_save_path($session_path);

$lifetime = 2592000; // 30 days
ini_set('session.gc_maxlifetime', $lifetime);
ini_set('session.use_strict_mode', '1');
// Own cookie name: other apps on the same host (Explorer, Lite) must not share it.
session_name('KODEWEBSESSID');

$is_https = (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');

session_set_cookie_params([
    'lifetime' => $lifetime,
    'path' => '/',
    'secure' => $is_https,
    'httponly' => true,
    'samesite' => 'Lax',
]);

if (session_status() === PHP_SESSION_NONE) {
    session_start();
}

// CSRF token, one per session. Sent by the front-end in the X-CSRF-Token header.
if (empty($_SESSION['csrf_token'])) {
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}

function kodeweb_csrf_token() {
    return $_SESSION['csrf_token'] ?? '';
}

function kodeweb_csrf_valid() {
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? ($_POST['_csrf'] ?? '');
    $expected = $_SESSION['csrf_token'] ?? '';
    return is_string($sent) && $expected !== '' && hash_equals($expected, $sent);
}
