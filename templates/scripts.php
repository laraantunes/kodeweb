<!-- Link App Controller JS -->
<script src="<?= kw_asset('app/api.js') ?>"></script>
<script src="<?= kw_asset('app/state.js') ?>"></script>
<script src="<?= kw_asset('app/editor.js') ?>"></script>
<script src="<?= kw_asset('app/layout.js') ?>"></script>
<script src="<?= kw_asset('app/init_status.js') ?>"></script>
<script src="<?= kw_asset('app/workspaces.js') ?>"></script>
<script src="<?= kw_asset('app/files.js') ?>"></script>
<script src="<?= kw_asset('app/tabs.js') ?>"></script>
<script src="<?= kw_asset('app/diff.js') ?>"></script>
<script src="<?= kw_asset('app/terminal.js') ?>"></script>
<script src="<?= kw_asset('app/database.js') ?>"></script>
<script src="<?= kw_asset('app/db_tools.js') ?>"></script>
<script src="<?= kw_asset('app/ftp.js') ?>"></script>
<script src="<?= kw_asset('app/git.js') ?>"></script>
<script src="<?= kw_asset('app/git_extra.js') ?>"></script>
<script src="<?= kw_asset('app/git_log.js') ?>"></script>
<script src="<?= kw_asset('app/upload.js') ?>"></script>
<script src="<?= kw_asset('app/storage.js') ?>"></script>
<script src="<?= kw_asset('app/markdown.js') ?>"></script>
<script src="<?= kw_asset('app/search.js') ?>"></script>
<script src="<?= kw_asset('app/modals.js') ?>"></script>
<script src="<?= kw_asset('app/mobile.js') ?>"></script>
<script src="<?= kw_asset('app/share.js') ?>"></script>
<script src="<?= kw_asset('app/desktop.js') ?>"></script>
<script src="<?= kw_asset('app/init.js') ?>"></script>
<script src="<?= kw_asset('app/plugins.js') ?>"></script>
<?php
foreach ($active_plugins as $plugin) {
    if (!empty($plugin['js']) && is_array($plugin['js'])) {
        foreach ($plugin['js'] as $js) {
            echo '<script src="' . kw_asset('plugins/' . $plugin['folder'] . '/' . $js) . '"></script>' . "\n";
        }
    }
}
?>
