<?php
// logout.php
require_once __DIR__ . '/config.php';

// Desktop: there is no logout, closing the app ends the session.
if (kw_is_desktop()) {
    header('Location: ./');
    exit;
}
require_once __DIR__ . '/session.php';
$_SESSION = array();
if (ini_get("session.use_cookies")) {
    $params = session_get_cookie_params();
    setcookie(session_name(), '', time() - 42000,
        $params["path"], $params["domain"],
        $params["secure"], $params["httponly"]
    );
}
session_destroy();
header("Location: login.php");
exit;
