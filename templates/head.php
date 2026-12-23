<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <title>KodeWeb IDE</title>
    <!-- Favicon link -->
    <link rel="icon" type="image/svg+xml" href="logo.svg">
    <link rel="stylesheet" href="<?= kw_asset('style.css') ?>">
    <link rel="stylesheet" href="<?= kw_asset('theme-light.css') ?>">
    <meta name="csrf-token" content="<?= htmlspecialchars(kodeweb_csrf_token()) ?>">
    
    <!-- PWA configuration -->
    <link rel="manifest" href="manifest.json?v=<?= urlencode($app_version) ?>">
    <meta name="theme-color" content="#140523">
    <script src="<?= kw_asset('app/theme.js') ?>" data-theme="<?= kw_interface_theme() ?>"></script>
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
    <link rel="apple-touch-icon" href="icon-192.png">

    <!-- Ace Editor Library from CDN -->
    <script src="https://cdnjs.cloudflare.com/ajax/libs/ace/1.32.7/ace.js" referrerpolicy="no-referrer"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/ace/1.32.7/ext-language_tools.min.js" referrerpolicy="no-referrer"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/marked/11.1.1/marked.min.js" referrerpolicy="no-referrer"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.1.6/purify.min.js" referrerpolicy="no-referrer"></script>
    
    <script>
        const CURRENT_USERNAME = <?= json_encode($current_username) ?>;
        const EDITOR_THEME = <?= json_encode($editor_theme) ?>;
        window.EDITOR_PREFS = <?= json_encode((object)($editor_prefs ?? [])) ?>;
        const APP_VERSION = <?= json_encode($app_version ?? 'v3.13.0') ?>;
        // Active plugins and their settings (Opções › Plugins), read by app/plugins.js.
        window.KW_PLUGINS = <?= json_encode(array_map(function ($p) { return ['folder' => $p['folder'], 'name' => $p['name'] ?? $p['folder']]; }, $active_plugins ?? []), JSON_HEX_TAG | JSON_HEX_AMP) ?>;
        window.KW_PLUGIN_SETTINGS = <?= json_encode((object)array_intersect_key($all_plugin_settings ?? [], array_flip(array_column($active_plugins ?? [], 'folder'))), JSON_HEX_TAG | JSON_HEX_AMP) ?>;
    </script>
    <?php
    foreach ($active_plugins as $plugin) {
        if (!empty($plugin['css']) && is_array($plugin['css'])) {
            foreach ($plugin['css'] as $css) {
                echo '<link rel="stylesheet" href="' . kw_asset('plugins/' . $plugin['folder'] . '/' . $css) . '">' . "\n";
            }
        }
    }
    ?>
</head>
