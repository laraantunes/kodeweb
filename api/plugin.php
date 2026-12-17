<?php
// api/plugin.php - Backend of a plugin: plugins/<folder>/api.php, reached as
// POST api/plugin.php with plugin=<folder>&action=<name>. Login and CSRF come from base.php.
require_once __DIR__ . '/base.php';

define('KODEWEB_PLUGIN_API', true);

try {
    $plugin = (string)($_POST['plugin'] ?? $_GET['plugin'] ?? '');
    if (!preg_match('/^[a-z0-9_\-]{1,64}$/i', $plugin)) {
        throw new Exception('Plugin inválido.');
    }
    $user_settings = kw_user_settings();
    if (!in_array($plugin, $user_settings['plugins']['active'] ?? [], true)) {
        throw new Exception('Este plugin está desligado em Opções › Plugins.');
    }
    $plugin_file = $rootDir . '/plugins/' . $plugin . '/api.php';
    if (!is_file($plugin_file)) {
        throw new Exception('Este plugin não tem backend.');
    }

    // What the plugin's api.php can use: $action, $plugin_settings, $plugin_data_dir and
    // everything from base.php (get_absolute_path, WORKSPACE_ROOT, run_with_timeout...).
    $plugin_settings = $user_settings['plugin_settings'][$plugin] ?? [];
    $plugin_data_dir = kw_plugin_data_dir($plugin);

    // Long commands (artisan, uploads) must not hold the session lock.
    session_write_close();

    $result = (function () use ($plugin_file, $action, $plugin_settings, $plugin_data_dir, $rootDir) {
        return require $plugin_file;
    })();
    if (!is_array($result)) $result = [];

    echo json_encode(['success' => true] + $result, JSON_INVALID_UTF8_SUBSTITUTE);
} catch (Throwable $e) {
    http_response_code(400);
    kodeweb_log_error('plugin:' . ($plugin ?? '') . ':' . $action, $e->getMessage());
    echo json_encode(['success' => false, 'message' => $e->getMessage()], JSON_INVALID_UTF8_SUBSTITUTE);
}
