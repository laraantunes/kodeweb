<?php
// auth.php - Session and Authentication Controller

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/session.php';

$is_api = defined('IS_API') && IS_API;

// Desktop mode: local loopback protected by per-launch token from Electron
if (kw_is_desktop()) {
    $expected_token = (string)getenv('KODEWEB_DESKTOP_TOKEN');
    $sent_token = (string)($_SERVER['HTTP_X_KODEWEB_DESKTOP_TOKEN'] ?? '');
    // Fail closed: without a token from Electron nobody gets in.
    if ($expected_token === '' || !hash_equals($expected_token, $sent_token)) {
        http_response_code(403);
        if ($is_api) {
            header('Content-Type: application/json');
            echo json_encode(['success' => false, 'error' => 'Forbidden']);
        } else {
            echo 'Acesso restrito ao aplicativo KodeWeb Desktop.';
        }
        exit;
    }
    $_SESSION['logged_in'] = true;
    if (empty($_SESSION['username'])) {
        $_SESSION['username'] = 'desktop';
    }
    return;
}

$auth_file = kw_data_dir() . '/auth.enc';

// Check if installation is complete
if (!file_exists($auth_file)) {
    if ($is_api) {
        header('Content-Type: application/json');
        echo json_encode(['success' => false, 'error' => 'Not installed']);
        exit;
    } else {
        header("Location: install.php");
        exit;
    }
}

// Check if user is logged in
if (empty($_SESSION['logged_in'])) {
    if ($is_api) {
        header('Content-Type: application/json');
        echo json_encode(['success' => false, 'error' => 'Unauthorized']);
        exit;
    } else {
        header("Location: login.php");
        exit;
    }
}
