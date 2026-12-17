// PHP Info: phpinfo() of the server in a tab, opened from Opções › Sobre or the command palette.
(function () {
    if (!window.KodeWeb) return;

    KodeWeb.addTab('phpinfo', {
        title: '🐘 PHP Info',
        render(container) {
            container.innerHTML = '<iframe src="plugins/phpinfo/index.php" title="PHP Info" style="width: 100%; height: 100%; border: none; display: block; background: #fff;"></iframe>';
        }
    });

    const logo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 148 78" width="20" height="11" style="vertical-align: middle;"><ellipse cx="74" cy="39" rx="74" ry="39" fill="#777bb3"/><path d="M26.7 51.5h8.9c9.3 0 12-5.5 12-9.6 0-5.8-3.7-9.5-11.8-9.5H23.5l-3.3 19.1zm2.3-15.5H35c4.7 0 6.6 2 6.6 5.5 0 4-3 5.9-6.3 5.9H31l1.9-11.4zm23 15.5H57l2.2-12.7c.3-1.6 1.7-3.1 4.1-3.1h2.2l-2.7 15.8h4.9l2.7-15.8h2.2c2.4 0 3.7 1.4 3.4 3.1l-2.2 12.7h4.9l2.4-13.8c.7-4-1.9-6.5-6.5-6.5h-5.2l.6-3.4H62.6l-3.4 19.1zM93 51.5h8.9c9.3 0 12-5.5 12-9.6 0-5.8-3.7-9.5-11.8-9.5H89.9l-3.3 19.1zm2.4-15.5h5.9c4.7 0 6.6 2 6.6 5.5 0 4-3 5.9-6.3 5.9h-4.3l1.9-11.4z" fill="#0b0114"/></svg>';

    KodeWeb.addButton('about', {
        id: 'plugin_phpinfo-btn',
        html: '<span style="display:inline-flex; align-items:center; gap:6px;">' + logo + ' Abrir PHP Info</span>',
        onClick: () => {
            closeModal('modal-options');
            KodeWeb.openTab('phpinfo');
        }
    });

    KodeWeb.addCommand({ id: 'phpinfo.open', title: 'PHP Info: abrir', run: () => KodeWeb.openTab('phpinfo') });
})();
