// Interface theme (dark, light or automatic). Loaded in <head>, before anything is painted.
// The choice comes from the server (user-settings.yaml), because the Desktop opens on a
// different port each time and would lose anything kept in localStorage.
(function () {
    const root = document.documentElement;
    const system = window.matchMedia('(prefers-color-scheme: light)');
    const MODES = ['dark', 'light', 'auto'];
    let mode = document.currentScript.dataset.theme;
    if (!MODES.includes(mode)) mode = 'dark';

    const isLight = () => mode === 'light' || (mode === 'auto' && system.matches);

    function apply() {
        const theme = isLight() ? 'light' : 'dark';
        const changed = root.dataset.theme && root.dataset.theme !== theme;
        root.dataset.theme = theme;
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.content = theme === 'light' ? '#ffffff' : '#140523';
        if (changed) document.dispatchEvent(new CustomEvent('kodeweb-theme', { detail: { theme } }));
    }

    system.addEventListener('change', apply);
    apply();

    window.KodeWebTheme = {
        get: () => mode,
        set(value) {
            mode = MODES.includes(value) ? value : 'dark';
            apply();
        },
        isLight
    };
})();
