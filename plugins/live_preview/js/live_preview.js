// Prévia ao vivo: the page beside the code. URL mode loads the saved file from the web server;
// HTML with unsaved changes (or files that have no address) is shown from the editor's text.
(function () {
    if (!window.KodeWeb) return;
    const P = 'live_preview';
    const DEFAULTS = { base_url: '', live: true, delay: 600 };
    const URL_KEY = 'kodeweb_live_preview_urls';
    const st = { wanted: false, pane: null, btn: null, tab: null, session: null, onChange: null, timer: null, width: '100%', mode: '' };

    const isHtml = (n) => /\.(html?|svg)$/i.test(n);
    const previewable = (n) => isHtml(n) || /\.php$/i.test(n);

    function baseUrl() {
        const b = String(KodeWeb.settings(P, DEFAULTS).base_url || '').trim();
        try { return new URL(b || '../', location.href).href.replace(/\/?$/, '/'); } catch (e) { return new URL('../', location.href).href; }
    }
    function savedUrls() {
        try { return JSON.parse(localStorage.getItem(URL_KEY) || '{}'); } catch (e) { return {}; }
    }
    function urlFor(tab) {
        if (tab.isRemote || tab.isLocal || tab.isNew) return '';
        const custom = savedUrls()[tab.path];
        if (custom) return custom;
        return baseUrl() + tab.path.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
    }
    function editorEl() { return document.getElementById('editor'); }
    function wrapper() { return editorEl() && editorEl().parentElement; }

    function build() {
        if (st.pane) return;
        const w = wrapper();
        if (!w) return;
        st.btn = document.createElement('button');
        st.btn.id = 'kw-lp-btn';
        st.btn.type = 'button';
        st.btn.className = 'hidden';
        st.btn.title = 'Prévia ao vivo (Ctrl+Alt+P)';
        st.btn.addEventListener('click', toggle);
        w.appendChild(st.btn);

        st.pane = document.createElement('div');
        st.pane.id = 'kw-lp-pane';
        st.pane.className = 'kw-side-pane hidden';
        st.pane.innerHTML = `
            <div class="kw-lp-bar">
                <button type="button" class="btn btn-sm" data-act="reload" title="Recarregar">↻</button>
                <input type="text" class="form-input kw-lp-url" spellcheck="false" title="Endereço da prévia. Mude e aperte Enter: fica guardado para este arquivo.">
                <span class="kw-lp-mode"></span>
                <span class="kw-lp-dev">
                    <button type="button" class="btn btn-sm" data-w="390" title="Celular (390px)">📱</button>
                    <button type="button" class="btn btn-sm" data-w="768" title="Tablet (768px)">▯</button>
                    <button type="button" class="btn btn-sm active" data-w="100%" title="Largura toda">🖥️</button>
                </span>
                <button type="button" class="btn btn-sm" data-act="open" title="Abrir em outra aba do navegador">↗</button>
                <button type="button" class="btn btn-sm" data-act="close" title="Fechar a prévia">✕</button>
            </div>
            <div class="kw-lp-stage"></div>`;
        w.appendChild(st.pane);

        st.pane.addEventListener('click', (e) => {
            const dev = e.target.closest('[data-w]');
            if (dev) {
                st.width = dev.dataset.w;
                st.pane.querySelectorAll('[data-w]').forEach(b => b.classList.toggle('active', b === dev));
                sizeFrame();
                return;
            }
            const act = e.target.closest('[data-act]');
            if (!act) return;
            if (act.dataset.act === 'reload') refresh(true);
            if (act.dataset.act === 'close') toggle();
            if (act.dataset.act === 'open') openOutside();
        });
        const url = st.pane.querySelector('.kw-lp-url');
        url.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || !st.tab) return;
            const map = savedUrls();
            const v = url.value.trim();
            const auto = baseUrl() + st.tab.path.replace(/^\/+/, '');
            if (v && v !== auto) map[st.tab.path] = v; else delete map[st.tab.path];
            localStorage.setItem(URL_KEY, JSON.stringify(map));
            refresh(true);
        });
    }

    function frame() {
        const stage = st.pane.querySelector('.kw-lp-stage');
        let f = stage.querySelector('iframe');
        if (!f) {
            stage.innerHTML = '';
            f = document.createElement('iframe');
            stage.appendChild(f);
        }
        return f;
    }
    function sizeFrame() {
        const stage = st.pane.querySelector('.kw-lp-stage');
        const f = stage.querySelector('iframe');
        stage.classList.toggle('kw-lp-device', st.width !== '100%');
        if (f) f.style.width = st.width === '100%' ? '100%' : st.width + 'px';
    }
    function message(html) {
        st.pane.querySelector('.kw-lp-stage').innerHTML = `<div class="kw-lp-msg">${html}</div>`;
    }

    function srcdocOf(tab) {
        let text = tab.session.getValue();
        const url = urlFor(tab);
        const dir = url ? url.slice(0, url.lastIndexOf('/') + 1) : baseUrl();
        if (/\.svg$/i.test(tab.name)) return `<!DOCTYPE html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh">${text}</body></html>`;
        const base = `<base href="${dir.replace(/"/g, '%22')}">`;
        if (/<head[^>]*>/i.test(text)) return text.replace(/<head[^>]*>/i, (m) => m + base);
        return base + text;
    }

    // force: reload even when nothing changed (↻ button, after saving).
    function refresh(force) {
        if (!st.pane || !st.tab) return;
        const tab = st.tab;
        const dirty = !!(tab.raw && tab.raw.isDirty);
        const url = urlFor(tab);
        const live = KodeWeb.settings(P, DEFAULTS).live;
        const input = st.pane.querySelector('.kw-lp-url');
        const mode = st.pane.querySelector('.kw-lp-mode');
        if (document.activeElement !== input) input.value = url;
        input.disabled = !url;

        const useText = isHtml(tab.name) && (!url || (dirty && live));
        if (useText) {
            const f = frame();
            // No allow-same-origin: the text being typed must not reach the IDE.
            f.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-popups');
            f.removeAttribute('src');
            f.srcdoc = srcdocOf(tab);
            st.mode = 'text';
            mode.textContent = dirty ? 'não salvo' : '';
            mode.title = 'Mostrando o texto do editor. Pedidos (fetch) para outros arquivos podem falhar até salvar.';
            sizeFrame();
            return;
        }
        if (!url) {
            st.mode = '';
            mode.textContent = '';
            message(tab.isRemote ? 'Arquivos do FTP não têm endereço aqui.<br>A prévia de HTML mostra o texto do editor; PHP precisa rodar no servidor.'
                : 'Salve o arquivo no workspace para ver a prévia.');
            return;
        }
        const f = frame();
        if (!force && st.mode === 'url' && f.dataset.url === url) {
            mode.textContent = dirty ? 'salve para atualizar' : '';
            return;
        }
        f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads');
        f.removeAttribute('srcdoc');
        f.dataset.url = url;
        // A new query string each time skips the browser cache after a save.
        const u = new URL(url, location.href);
        if (force) u.searchParams.set('_kw', Date.now().toString(36));
        f.src = u.href;
        st.mode = 'url';
        mode.textContent = dirty ? 'salve para atualizar' : '';
        mode.title = '';
        sizeFrame();
    }

    function openOutside() {
        if (!st.tab) return;
        if (st.mode === 'url') {
            window.open(urlFor(st.tab), '_blank', 'noopener');
        } else if (st.mode === 'text') {
            const blob = new Blob([srcdocOf(st.tab)], { type: 'text/html' });
            window.open(URL.createObjectURL(blob), '_blank', 'noopener');
        }
    }

    function watch(tab) {
        if (st.session && st.onChange) st.session.off('change', st.onChange);
        st.session = tab ? tab.session : null;
        if (!st.session) return;
        st.onChange = () => {
            clearTimeout(st.timer);
            if (!st.wanted || !st.tab || !isHtml(st.tab.name) || !KodeWeb.settings(P, DEFAULTS).live) return;
            st.timer = setTimeout(() => refresh(false), Math.max(150, parseInt(KodeWeb.settings(P, DEFAULTS).delay, 10) || 600));
        };
        st.session.on('change', st.onChange);
    }

    function layout(show) {
        const ed = editorEl();
        st.pane.classList.toggle('hidden', !show);
        st.btn.classList.toggle('kw-lp-on', show);
        st.btn.innerHTML = show ? '<span>✕</span> Fechar prévia' : '<span>👁️</span> Prévia';
        if (show) ed.style.right = window.innerWidth <= 768 ? '0' : '50%';
        else if (!window.mdPreviewActive && !document.querySelector('.kw-side-pane:not(.hidden)')) ed.style.right = '0';
        const editor = KodeWeb.editor();
        if (editor) editor.resize();
    }

    // Runs on every tab change: the button only shows for files that have a preview.
    function sync() {
        build();
        if (!st.pane) return;
        const tab = KodeWeb.activeTab();
        const ok = !!(tab && previewable(tab.name) && !(tab.raw && (tab.raw.isSpecial || tab.raw.readOnly)));
        st.btn.classList.toggle('hidden', !ok);
        const changed = !st.tab || !tab || st.tab.path !== tab.path;
        st.tab = ok ? tab : null;
        watch(st.tab);
        layout(ok && st.wanted);
        if (ok && st.wanted && changed) refresh(true);
    }

    function toggle() {
        build();
        const tab = KodeWeb.activeTab();
        if (!st.wanted && !(tab && previewable(tab.name))) {
            KodeWeb.toast('A prévia funciona em arquivos HTML, PHP, Blade e SVG.', 'info');
            return;
        }
        st.wanted = !st.wanted;
        st.tab = null;
        sync();
        if (!st.wanted && st.pane) message('');
    }

    KodeWeb.on('tab', sync);
    KodeWeb.on('open', sync);
    KodeWeb.on('saved', (ctx) => {
        if (st.wanted && st.tab && ctx && ctx.path === st.tab.path) refresh(true);
    });
    KodeWeb.on('settings:' + P, () => { if (st.wanted && st.tab) refresh(true); });
    window.addEventListener('resize', () => { if (st.wanted && st.tab) layout(true); });

    KodeWeb.addCommand({ id: 'live_preview.toggle', title: 'Prévia ao vivo: abrir ou fechar', key: { win: 'Ctrl-Alt-P', mac: 'Command-Alt-P' }, run: toggle });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'base_url', label: 'Endereço do workspace', type: 'text', placeholder: new URL('../', location.href).href, help: 'Onde a pasta do workspace abre no navegador. Vazio usa a pasta acima da IDE. Em Blade ou rotas do Laravel, mude o endereço na barra da prévia: ele fica guardado para aquele arquivo.' },
        { key: 'live', label: 'Atualizar HTML enquanto digita', type: 'checkbox', help: 'Sem salvar, a prévia mostra o texto do editor. PHP só atualiza ao salvar.' },
        { key: 'delay', label: 'Espera depois de digitar (ms)', type: 'number', min: 150, max: 5000 }
    ], DEFAULTS));
})();
