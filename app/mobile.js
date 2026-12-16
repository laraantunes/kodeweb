// Phone layout: one panel at a time, switched by the bottom bar (replaces KodeWeb Lite).

const mobileQuery = window.matchMedia('(max-width: 768px)');

function isMobileLayout() {
    return mobileQuery.matches;
}

function setMobileView(view) {
    document.body.dataset.mobileView = view;
    document.querySelectorAll('#mobile-nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    try { sessionStorage.setItem('kodeweb_mobile_view', view); } catch (e) {}
    if (view === 'git' && typeof openGitExplorer === 'function') {
        openGitExplorer();
    } else if (view === 'editor' && state.activeTabPath === 'git_explorer') {
        // Back to the last file instead of the Git tab.
        const files = Object.keys(state.openTabs).filter(p => p !== 'git_explorer');
        if (files.length) activateTab(files[files.length - 1]);
    }
    requestAnimationFrame(() => {
        if (state.editor) state.editor.resize();
        if (view === 'terminal') {
            const input = document.querySelector('#panel-bottom input, #panel-bottom textarea');
            if (input) input.focus({ preventScroll: true });
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const nav = document.getElementById('mobile-nav');
    if (!nav) return;
    nav.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-view]');
        if (btn) setMobileView(btn.dataset.view);
    });

    // ⋯ opens the header buttons as a sheet.
    const menuBtn = document.getElementById('mobile-menu-btn');
    menuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        document.body.classList.toggle('mobile-menu-open');
    });
    document.addEventListener('click', (e) => {
        if (!document.body.classList.contains('mobile-menu-open')) return;
        if (e.target.closest('.panel-toggles .toggle-btn') || !e.target.closest('.panel-toggles')) {
            document.body.classList.remove('mobile-menu-open');
        }
    });

    // Opening a file (tree, Ctrl+P, search results) brings the editor to the front.
    const originalOpenFile = window.openFile;
    if (typeof originalOpenFile === 'function') {
        window.openFile = async function (...args) {
            const result = await originalOpenFile.apply(this, args);
            if (window.__kwTabsRestored && isMobileLayout() && document.body.dataset.mobileView !== 'editor') setMobileView('editor');
            return result;
        };
    }
    const originalOpenBlank = window.openNewBlankFile;
    if (typeof originalOpenBlank === 'function') {
        window.openNewBlankFile = function (...args) {
            const r = originalOpenBlank.apply(this, args);
            if (isMobileLayout()) setMobileView('editor');
            return r;
        };
    }

    let saved = null;
    try { saved = sessionStorage.getItem('kodeweb_mobile_view'); } catch (e) {}
    setMobileView(saved || 'files');
    mobileQuery.addEventListener('change', () => {
        document.body.classList.remove('mobile-menu-open');
        setTimeout(() => state.editor && state.editor.resize(), 50);
    });
});
