<?php

$app_version = "v3.23.1";

if (!function_exists('kw_is_desktop')) {
    function kw_is_desktop() {
        return getenv('KODEWEB_DESKTOP') === '1';
    }

    function kw_data_dir() {
        $custom = getenv('KODEWEB_DATA_DIR');
        $dir = ($custom !== false && trim($custom) !== '')
            ? rtrim(trim($custom), '/\\')
            : __DIR__ . '/data';
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        return $dir;
    }

    function kw_connections_dir() {
        $custom = getenv('KODEWEB_CONNECTIONS_DIR');
        if ($custom !== false && trim($custom) !== '') {
            $dir = rtrim(trim($custom), '/\\');
        } elseif (getenv('KODEWEB_DATA_DIR') !== false && trim((string)getenv('KODEWEB_DATA_DIR')) !== '') {
            $dir = kw_data_dir() . '/connections';
        } else {
            $dir = __DIR__ . '/connections';
        }
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        return $dir;
    }

    function kw_key_file() {
        $custom = getenv('KODEWEB_KEY_FILE');
        if ($custom !== false && trim($custom) !== '') {
            return trim($custom);
        }
        if (getenv('KODEWEB_DATA_DIR') !== false && trim((string)getenv('KODEWEB_DATA_DIR')) !== '') {
            return kw_data_dir() . '/.key';
        }
        return __DIR__ . '/.key';
    }

    function kw_env_file() {
        if (getenv('KODEWEB_DATA_DIR') !== false && trim((string)getenv('KODEWEB_DATA_DIR')) !== '') {
            return kw_data_dir() . '/.env';
        }
        return __DIR__ . '/.env';
    }
}

$local = kw_is_desktop();
$env = [];
$env_file = kw_env_file();
if (file_exists($env_file)) {
    $parsed_env = @parse_ini_file($env_file);
    if (is_array($parsed_env)) {
        $env = $parsed_env;
        if (isset($env['LOCAL_ENV'])) {
            $local = ($env['LOCAL_ENV'] == '1');
        }
    }
}

/** Interface theme (Opções › Interface): 'dark', 'light' or 'auto'. Read without the YAML library, so the login can use it. */
function kw_interface_theme() {
    $file = kw_data_dir() . '/user-settings.yaml';
    $yaml = is_file($file) ? (string)@file_get_contents($file) : '';
    return preg_match('/^interface:\s*\n\s+theme:\s*[\'"]?(dark|light|auto)\b/m', $yaml, $m) ? $m[1] : 'dark';
}

/** Asset URL that only changes when the file changes (keeps browser/PWA cache valid). */
function kw_asset($rel) {
    $file = __DIR__ . '/' . $rel;
    $v = is_file($file) ? filemtime($file) : time();
    return htmlspecialchars($rel, ENT_QUOTES) . '?v=' . $v;
}
