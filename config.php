<?php

$app_version = "v3.0.0";

$local = false;
$env_file = __DIR__ . '/.env';
if (file_exists($env_file)) {
    $env = parse_ini_file($env_file);
    if (isset($env['LOCAL_ENV']) && $env['LOCAL_ENV'] == '1') {
        $local = true;
    }
}

/** Asset URL that only changes when the file changes (keeps browser/PWA cache valid). */
function kw_asset($rel) {
    $file = __DIR__ . '/' . $rel;
    $v = is_file($file) ? filemtime($file) : time();
    return htmlspecialchars($rel, ENT_QUOTES) . '?v=' . $v;
}
