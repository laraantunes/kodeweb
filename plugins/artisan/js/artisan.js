// Artisan e rotas: everyday Artisan commands with their output, and a searchable route list.
(function () {
    if (!window.KodeWeb) return;
    const P = 'artisan';
    const DEFAULT_COMMANDS = [
        'about',
        'migrate:status',
        'migrate',
        'optimize:clear',
        'config:clear',
        'route:clear',
        'view:clear',
        'cache:clear',
        'queue:failed',
        'schedule:list',
        'storage:link'
    ].join('\n');
    const DEFAULTS = { commands: DEFAULT_COMMANDS, timeout: 120 };
    // Commands that change the database or delete data: always confirmed.
    const DANGER = /^(migrate(\s|$)|migrate:(fresh|refresh|reset|rollback)|db:(wipe|seed)|queue:(flush|clear)|cache:forget)/;

    const st = { el: null, project: null, routes: [], view: 'commands', running: false };

    function el(sel) { return st.el.querySelector(sel); }

    function commandList() {
        return String(KodeWeb.settings(P, DEFAULTS).commands || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    }

    function renderButtons() {
        const box = el('.kwart-buttons');
        box.innerHTML = '';
        commandList().forEach(cmd => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn btn-sm kwart-cmd' + (DANGER.test(cmd) ? ' kwart-danger' : '');
            b.textContent = cmd;
            b.title = 'php artisan ' + cmd;
            b.addEventListener('click', () => run(cmd));
            box.appendChild(b);
        });
    }

    function addOutput(cmd, text, meta, error) {
        const out = el('.kwart-output');
        const empty = out.querySelector('.kw-ptab-empty');
        if (empty) empty.remove();
        const block = document.createElement('div');
        block.className = 'kwart-run' + (error ? ' kwart-run-error' : '');
        block.innerHTML = `<div class="kwart-run-head"><span>$ php artisan ${KodeWeb.escape(cmd)}</span><span class="kw-ptab-status">${KodeWeb.escape(meta || '')}</span></div>`;
        const pre = document.createElement('pre');
        pre.className = 'kw-pre';
        pre.textContent = text || '(sem saída)';
        block.appendChild(pre);
        out.appendChild(block);
        out.scrollTop = out.scrollHeight;
        return block;
    }

    async function run(cmd) {
        if (!st.project && st.project !== '') {
            KodeWeb.toast('Escolha um projeto Laravel.', 'error');
            return;
        }
        cmd = cmd.trim().replace(/^(php\s+)?artisan\s+/i, '');
        if (!cmd) return;
        if (DANGER.test(cmd) && !(await KodeWeb.confirm(`Rodar "php artisan ${cmd}" em ${projectLabel()}? Esse comando altera o banco ou apaga dados.`))) return;
        showView('commands');
        const block = addOutput(cmd, 'Rodando…', '');
        st.running = true;
        el('.kwart-status').textContent = 'Rodando ' + cmd + '…';
        try {
            const res = await KodeWeb.api(P, 'run', { project: st.project, command: cmd });
            block.querySelector('pre').textContent = res.output.trim() || '(sem saída)';
            block.querySelector('.kw-ptab-status').textContent = (res.timed_out ? 'interrompido · ' : '') + String(res.seconds).replace('.', ',') + ' s';
            if (res.timed_out) block.classList.add('kwart-run-error');
            if (/route:(clear|cache)|optimize/.test(cmd)) st.routes = [];
        } catch (err) {
            block.querySelector('pre').textContent = err.message;
            block.classList.add('kwart-run-error');
        } finally {
            st.running = false;
            el('.kwart-status').textContent = '';
            const out = el('.kwart-output');
            out.scrollTop = out.scrollHeight;
        }
    }

    function projectLabel() {
        return st.project === '' ? 'raiz do workspace' : st.project;
    }

    async function loadProjects() {
        const select = el('.kwart-project');
        try {
            const res = await KodeWeb.api(P, 'projects');
            select.innerHTML = '';
            if (!res.projects.length) {
                select.innerHTML = '<option value="">Nenhum projeto Laravel no workspace</option>';
                st.project = null;
                return;
            }
            res.projects.forEach(p => {
                const o = document.createElement('option');
                o.value = p;
                o.textContent = p === '' ? res.workspace + ' (raiz)' : p;
                select.appendChild(o);
            });
            let saved = null;
            try { saved = localStorage.getItem('kodeweb_artisan_project'); } catch (e) {}
            // The project of the file in front wins over the last one used.
            const tab = KodeWeb.activeTab();
            const fromTab = tab && !tab.isRemote && !tab.isLocal ? res.projects.filter(p => p && tab.path.replace(/\\/g, '/').startsWith(p + '/')).sort((a, b) => b.length - a.length)[0] : null;
            const pick = [fromTab, st.project, saved].find(p => p !== null && p !== undefined && res.projects.includes(p));
            select.value = pick !== undefined ? pick : res.projects[0];
            st.project = select.value;
        } catch (err) {
            select.innerHTML = '<option value="">Erro ao procurar projetos</option>';
            KodeWeb.toast(err.message, 'error');
        }
    }

    function showView(view) {
        st.view = view;
        st.el.querySelectorAll('.kwart-switch button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
        el('.kwart-commands').classList.toggle('hidden', view !== 'commands');
        el('.kwart-routes').classList.toggle('hidden', view !== 'routes');
        if (view === 'routes' && !st.routes.length) loadRoutes();
        if (view === 'routes') setTimeout(() => el('.kwart-route-search').focus(), 50);
    }

    async function loadRoutes() {
        const body = el('.kwart-route-list');
        body.innerHTML = '<div class="kw-ptab-empty">Lendo as rotas (php artisan route:list)…</div>';
        try {
            const res = await KodeWeb.api(P, 'routes', { project: st.project });
            st.routes = res.routes;
            renderRoutes();
        } catch (err) {
            body.innerHTML = `<div class="kw-ptab-empty" style="color: var(--accent-error)">${KodeWeb.escape(err.message)}</div>`;
        }
    }

    function renderRoutes() {
        const q = el('.kwart-route-search').value.trim().toLowerCase();
        const body = el('.kwart-route-list');
        const list = st.routes.filter(r => !q || [r.method, r.uri, r.name, r.action].join(' ').toLowerCase().includes(q));
        el('.kwart-route-count').textContent = `${list.length} de ${st.routes.length} rota${st.routes.length === 1 ? '' : 's'}`;
        if (!list.length) {
            body.innerHTML = `<div class="kw-ptab-empty">${st.routes.length ? 'Nenhuma rota com essa busca.' : 'Nenhuma rota.'}</div>`;
            return;
        }
        const rows = list.slice(0, 1000).map((r, i) => {
            const methods = r.method.split('|').filter(m => m !== 'HEAD').map(m => `<span class="kwart-method kwart-m-${m.toLowerCase()}">${KodeWeb.escape(m)}</span>`).join('');
            const isClass = /^[A-Za-z_\\][\w\\]*(@\w+)?$/.test(r.action) && r.action.includes('\\');
            const action = isClass
                ? `<span class="kw-link" data-target="${KodeWeb.escape(r.action)}">${KodeWeb.escape(r.action.replace(/^App\\Http\\Controllers\\/, ''))}</span>`
                : `<span class="kwart-muted">${KodeWeb.escape(r.action)}</span>`;
            return `<tr title="${KodeWeb.escape(r.middleware ? 'Middleware: ' + r.middleware : '')}"><td class="kwart-methods">${methods}</td><td class="kwart-uri">/${KodeWeb.escape(r.uri.replace(/^\//, ''))}</td><td class="kwart-name">${KodeWeb.escape(r.name || '')}</td><td>${action}</td></tr>`;
        }).join('');
        body.innerHTML = `<table class="kwart-table"><thead><tr><th>Método</th><th>URI</th><th>Nome</th><th>Ação</th></tr></thead><tbody>${rows}</tbody></table>`;
    }

    function render(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">🛠️ Artisan</span>
                    <select class="form-input kwart-project" title="Projeto Laravel"></select>
                    <span class="kwart-switch">
                        <button type="button" class="btn btn-sm active" data-view="commands">Comandos</button>
                        <button type="button" class="btn btn-sm" data-view="routes">Rotas</button>
                    </span>
                    <span class="kw-ptab-status kwart-status"></span>
                </div>
                <div class="kwart-commands kw-ptab kw-ptab-body">
                    <div class="kwart-buttons"></div>
                    <form class="kwart-free">
                        <span class="kwart-prompt">php artisan</span>
                        <input type="text" class="form-input kw-grow kwart-input" placeholder="make:model Post -m" autocomplete="off" spellcheck="false">
                        <button type="submit" class="btn btn-sm btn-primary">Executar</button>
                        <button type="button" class="btn btn-sm kwart-clear" title="Limpar a saída">🧹</button>
                    </form>
                    <div class="kwart-output kw-ptab-body"><div class="kw-ptab-empty">Escolha um comando acima ou digite um. A saída aparece aqui.</div></div>
                </div>
                <div class="kwart-routes kw-ptab kw-ptab-body hidden">
                    <div class="kwart-route-bar">
                        <input type="search" class="form-input kw-grow kwart-route-search" placeholder="Buscar por URI, nome, método ou controller…">
                        <span class="kw-ptab-status kwart-route-count"></span>
                        <button type="button" class="btn btn-sm kwart-route-reload">⟳ Atualizar</button>
                    </div>
                    <div class="kwart-route-list kw-ptab-body"></div>
                </div>
            </div>`;
        st.el = container;
        renderButtons();
        el('.kwart-project').addEventListener('change', (e) => {
            st.project = e.target.value;
            st.routes = [];
            try { localStorage.setItem('kodeweb_artisan_project', st.project); } catch (er) {}
            if (st.view === 'routes') loadRoutes();
        });
        st.el.querySelectorAll('.kwart-switch button').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
        const history = [];
        let hIdx = -1;
        const input = el('.kwart-input');
        el('.kwart-free').addEventListener('submit', (e) => {
            e.preventDefault();
            const v = input.value.trim();
            if (!v) return;
            history.unshift(v);
            hIdx = -1;
            input.value = '';
            run(v);
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowUp' && history.length) {
                e.preventDefault();
                hIdx = Math.min(history.length - 1, hIdx + 1);
                input.value = history[hIdx];
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                hIdx = Math.max(-1, hIdx - 1);
                input.value = hIdx < 0 ? '' : history[hIdx];
            }
        });
        el('.kwart-clear').addEventListener('click', () => {
            el('.kwart-output').innerHTML = '<div class="kw-ptab-empty">Saída limpa.</div>';
        });
        let t;
        el('.kwart-route-search').addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderRoutes, 120); });
        el('.kwart-route-reload').addEventListener('click', loadRoutes);
        el('.kwart-route-list').addEventListener('click', async (e) => {
            const link = e.target.closest('.kw-link');
            if (!link) return;
            try {
                const res = await KodeWeb.api(P, 'locate', { project: st.project, target: link.dataset.target });
                await KodeWeb.openAt(res.path, res.line);
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            }
        });
        loadProjects();
    }

    KodeWeb.addTab(P, { title: '🛠️ Artisan', render });
    const open = (view) => {
        KodeWeb.openTab(P);
        if (view && st.el) showView(view);
    };
    KodeWeb.addButton('header', { icon: '🛠️', label: 'Artisan e rotas', onClick: () => open() });
    KodeWeb.addCommand({ id: 'artisan.open', title: 'Artisan: abrir', run: () => open('commands') });
    KodeWeb.addCommand({ id: 'artisan.routes', title: 'Artisan: lista de rotas', run: () => open('routes') });
    KodeWeb.addCommand({ id: 'artisan.optimize', title: 'Artisan: optimize:clear', run: () => { open('commands'); run('optimize:clear'); } });
    KodeWeb.on('settings:' + P, () => { if (st.el) renderButtons(); });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'commands', label: 'Botões de comandos', type: 'textarea', rows: 8, help: 'Um comando por linha, sem o "php artisan". Os que mexem no banco ou apagam dados (migrate, db:wipe…) sempre pedem confirmação.' },
        { key: 'timeout', label: 'Tempo máximo de um comando (segundos)', type: 'number', min: 10, max: 600 }
    ], DEFAULTS));
})();
