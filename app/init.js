document.addEventListener('DOMContentLoaded', () => {
    if (window.location.pathname.endsWith('/index.php')) {
        window.history.replaceState(null, '', './' + window.location.search + window.location.hash);
    }

    initAceEditor();
    initLayoutResizers();
    initPanelToggles();
    fetchSystemStatus();
    loadFiles();
    loadDbConnections();
    initEventListeners();
    initLocalFileDrop();

    // Register PWA File Handler immediately so launchQueue is consumed synchronously on launch
    if (typeof initFileHandler === 'function') {
        initFileHandler();
    }
    
    restorePanelsState();
    // The phone layout only follows file opens after the saved tabs are back.
    window.__kwTabsReady = Promise.resolve(restoreTabsState()).finally(() => { window.__kwTabsRestored = true; });

    // Register Service Worker with version cache-busting for CDNs/Cloudflare
    if ('serviceWorker' in navigator) {
        const swVersion = typeof APP_VERSION !== 'undefined' ? APP_VERSION : 'v3.12.0';
        navigator.serviceWorker.register('sw.js?v=' + encodeURIComponent(swVersion), { updateViaCache: 'none' })
            .then(reg => {
                reg.update();
                console.log('Service Worker registrado com sucesso:', reg.scope);
            })
            .catch(err => console.error('Erro ao registrar Service Worker:', err));
    }
});
