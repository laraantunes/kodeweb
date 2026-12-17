// Composer e npm: a project's dependencies with installed and latest versions, its scripts
// and install/update, through plugins/deps/api.php.
(function () {
    if (!window.KodeWeb) return;
    const P = 'deps';
    const DEFAULTS = { timeout: 300 };
    // Scripts that keep running (watchers, servers): they only stop at the time limit.
    const LONG = /^(dev|watch|serve|start|hot)(:|$)/i;
    const st = { el: null, project: null, tool: 'composer', info: null, outdated: { composer: null, npm: null }, filter: 'all', busy: false };

    function el(s) { return st.el.querySelector(s); }
    const esc = (s) => KodeWeb.escape(String(s == null ? '' : s));
    const label = () => st.project === '' ? 'a raiz do workspace' : st.project;

    async function loadProjects(select) {
        const box = el('.kwdep-project');
        box.innerHTML = '<option>Carregando…</option>';
        try {
            const res = await KodeWeb.api(P, 'projects', {}, { background: true });
            if (!res.projects.length) {
                box.innerHTML = '<option value="">Nenhum projeto com composer.json ou package.json</option>';
                el('.kwdep-body').innerHTML = '<div class="kw-ptab-empty">Nenhum projeto com composer.json ou package.json no workspace (até 2 níveis).</div>';
                return;
            }
            box.innerHTML = res.projects.map(p => `<option value="${esc(p)}">${esc(p === '' ? res.workspace + ' (raiz)' : p)}</option>`).join('');
            const want = select !== undefined ? select : st.project;
            st.project = res.projects.includes(want) ? want : res.projects[0];
            box.value = st.project;
            loadInfo();
        } catch (err) {
            box.innerHTML = '<option>Erro</option>';
            KodeWeb.toast(err.message, 'error');
        }
    }

    async function loadInfo() {
        st.outdated = { composer: null, npm: null };
        el('.kwdep-body').innerHTML = '<div class="kw-ptab-empty">Lendo…</div>';
        try {
            st.info = await KodeWeb.api(P, 'info', { project: st.project }, { background: true });
            if (!st.info[st.tool]) st.tool = st.info.composer ? 'composer' : 'npm';
            render();
        } catch (err) {
            el('.kwdep-body').innerHTML = `<div class="kw-ptab-empty" style="color: var(--accent-error)">${esc(err.message)}</div>`;
        }
    }

    function major(v) {
        const m = String(v || '').replace(/^v/, '').match(/^(\d+)(?:\.(\d+))?/);
        return m ? [parseInt(m[1], 10), parseInt(m[2] || '0', 10)] : null;
    }

    // ok / minor (safe within the constraint) / major
    function level(pkg, od) {
        if (!od || !od.latest) return 'ok';
        if (od.status === 'semver-safe-update') return 'minor';
        if (od.status === 'update-possible') return 'major';
        const a = major(pkg.installed), b = major(od.latest);
        if (!a || !b) return 'minor';
        return b[0] > a[0] || (a[0] === 0 && b[1] > a[1]) ? 'major' : 'minor';
    }

    function render() {
        const info = st.info;
        el('.kwdep-switch').innerHTML = ['composer', 'npm'].filter(t => info[t]).map(t =>
            `<button type="button" class="btn btn-sm${t === st.tool ? ' active' : ''}" data-tool="${t}">${t === 'composer' ? '🐘 Composer' : '⬢ npm'}</button>`).join('');
        const d = info[st.tool];
        const body = el('.kwdep-body');
        if (!d) { body.innerHTML = '<div class="kw-ptab-empty">Nada aqui.</div>'; return; }
        const od = st.outdated[st.tool];
        const isC = st.tool === 'composer';
        const actions = isC ? [['install', 'install'], ['update', 'update', true], ['dump-autoload', 'dump-autoload'], ['validate', 'validate'], ['audit', 'audit']]
            : [['install', 'install'], ['update', 'update', true], ['audit', 'audit']];
        const notes = [];
        if (!d.tool) notes.push(`O ${isC ? 'composer' : 'npm'} não foi encontrado no servidor: é possível ver a lista, mas não rodar comandos.`);
        if (!d.has_vendor) notes.push(`A pasta ${isC ? 'vendor' : 'node_modules'} não existe: rode o install.`);
        else if (!d.has_lock) notes.push(`Sem ${isC ? 'composer.lock' : 'package-lock.json'}.`);

        let list = d.packages;
        if (st.filter === 'outdated' && od) list = list.filter(p => od[p.name]);
        if (st.filter === 'prod') list = list.filter(p => !p.dev);
        const outCount = od ? d.packages.filter(p => od[p.name]).length : null;
        const keep = body.querySelector('.kwdep-output'); // command output survives a redraw

        body.innerHTML = `
            <div class="kwdep-actions">
                <span class="kwdep-label">${isC ? 'composer' : 'npm'}</span>
                <button type="button" class="btn btn-sm btn-primary kwdep-check" ${d.tool ? '' : 'disabled'}>🔎 Ver desatualizadas</button>
                ${actions.map(([w, t, warn]) => `<button type="button" class="btn btn-sm${warn ? ' kwdep-warn' : ''}" data-what="${w}" ${d.tool ? '' : 'disabled'}>${t}</button>`).join('')}
                ${d.scripts.length ? '<span class="kwdep-sep"></span><span class="kwdep-label">scripts</span>' : ''}
                ${d.scripts.map(s => `<button type="button" class="btn btn-sm kwdep-script${LONG.test(s.name) ? ' kwdep-long' : ''}" data-script="${esc(s.name)}" title="${esc(s.body)}" ${d.tool ? '' : 'disabled'}>${esc(s.name)}</button>`).join('')}
            </div>
            ${notes.length ? `<div class="kwdep-note">${notes.map(esc).join('<br>')}</div>` : ''}
            <div class="kwdep-output"></div>
            <div class="kwdep-actions" style="border-bottom:0; padding-bottom: 6px">
                <span class="kw-ptab-status">${d.packages.length} dependência${d.packages.length === 1 ? '' : 's'}${outCount !== null ? ` · ${outCount} desatualizada${outCount === 1 ? '' : 's'}` : ''}</span>
                <span class="kwdep-filter">
                    <button type="button" class="btn btn-sm${st.filter === 'all' ? ' active' : ''}" data-filter="all">Todas</button>
                    <button type="button" class="btn btn-sm${st.filter === 'prod' ? ' active' : ''}" data-filter="prod">Sem dev</button>
                    <button type="button" class="btn btn-sm${st.filter === 'outdated' ? ' active' : ''}" data-filter="outdated" ${od ? '' : 'disabled title="Clique em Ver desatualizadas primeiro"'}>Desatualizadas</button>
                </span>
            </div>
            <table class="kwdep-table">
                <thead><tr><th>Pacote</th><th>Pede</th><th>Instalada</th><th>Mais nova</th><th></th></tr></thead>
                <tbody>${list.map(p => {
                    const o = od && od[p.name];
                    const lv = level(p, o);
                    const url = isC ? (p.platform ? '' : 'https://packagist.org/packages/' + p.name) : 'https://www.npmjs.com/package/' + p.name;
                    const name = url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name);
                    const installed = p.platform ? '<span class="kwdep-muted">plataforma</span>' : p.installed ? esc(p.installed) : '<span class="kwdep-missing">não instalada</span>';
                    const latest = !od || p.platform ? '<span class="kwdep-muted">—</span>' : o ? `<span class="kwdep-v-${lv}">${esc(o.latest)}</span>${o.abandoned ? ' <span class="kwdep-missing">abandonado</span>' : ''}` : '<span class="kwdep-v-ok">✓ em dia</span>';
                    const upd = o && d.tool ? `<button type="button" class="btn btn-sm kwdep-upd" data-update="${esc(p.name)}" title="${isC ? 'composer update ' : 'npm update '}${esc(p.name)}: até onde o ${isC ? 'composer.json' : 'package.json'} deixa">Atualizar</button>` : '';
                    return `<tr><td class="kwdep-name">${name}${p.dev ? '<span class="kwdep-dev">dev</span>' : ''}</td><td class="kwdep-muted">${esc(p.constraint)}</td><td>${installed}</td><td>${latest}</td><td style="text-align:right">${upd}</td></tr>`;
                }).join('') || '<tr><td colspan="5" class="kwdep-muted">Nada com esse filtro.</td></tr>'}</tbody>
            </table>`;
        if (keep) body.querySelector('.kwdep-output').replaceWith(keep);
    }

    function addOutput(title) {
        const out = el('.kwdep-output');
        out.querySelectorAll('.kwdep-run').forEach(b => b.classList.add('closed'));
        const block = document.createElement('div');
        block.className = 'kwdep-run';
        block.innerHTML = `<div class="kwdep-run-head"><span>$ ${esc(title)}</span><span class="kw-ptab-status">rodando…</span></div><pre class="kw-pre"></pre>`;
        block.querySelector('.kwdep-run-head').addEventListener('click', () => block.classList.toggle('closed'));
        out.prepend(block);
        return block;
    }

    async function run(data, title) {
        if (st.busy) { KodeWeb.toast('Espere o comando anterior terminar.', 'info'); return; }
        st.busy = true;
        el('.kwdep-status').textContent = 'Rodando ' + title + '…';
        const block = addOutput(title);
        try {
            const res = await KodeWeb.api(P, 'run', Object.assign({ project: st.project, tool: st.tool }, data));
            block.querySelector('pre').textContent = res.output.trim() || '(sem saída)';
            block.querySelector('.kw-ptab-status').textContent = (res.timed_out ? 'interrompido no limite · ' : '') + String(res.seconds).replace('.', ',') + ' s';
            if (res.timed_out || /\b(error|ERR!|failed)\b/i.test(res.output)) block.classList.add('kwdep-run-error');
        } catch (err) {
            block.querySelector('pre').textContent = err.message;
            block.querySelector('.kw-ptab-status').textContent = 'erro';
            block.classList.add('kwdep-run-error');
        } finally {
            st.busy = false;
            el('.kwdep-status').textContent = '';
        }
        // install/update change the installed versions
        if (data.what !== 'script' && data.what !== 'audit' && data.what !== 'validate') {
            st.info = await KodeWeb.api(P, 'info', { project: st.project }, { background: true }).catch(() => st.info);
            st.outdated[st.tool] = null;
            st.filter = 'all';
            render();
        }
    }

    async function checkOutdated() {
        if (st.busy) return;
        st.busy = true;
        const tool = st.tool;
        el('.kwdep-status').textContent = `Consultando ${tool === 'composer' ? 'o Packagist' : 'o npm'}… pode levar um tempo.`;
        el('.kwdep-check').disabled = true;
        try {
            const res = await KodeWeb.api(P, 'outdated', { project: st.project, tool });
            st.outdated[tool] = res.outdated || {};
            if (st.tool === tool) { st.filter = Object.keys(st.outdated[tool]).length ? 'outdated' : 'all'; render(); }
            el('.kwdep-status').textContent = res.timed_out ? 'A consulta passou do tempo limite.' : '';
        } catch (err) {
            el('.kwdep-status').textContent = '';
            KodeWeb.toast(err.message, 'error');
            const b = el('.kwdep-check');
            if (b) b.disabled = false;
        } finally {
            st.busy = false;
        }
    }

    function renderTab(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">📦 Dependências</span>
                    <select class="form-input kwdep-project"></select>
                    <button type="button" class="btn btn-sm kwdep-reload" title="Ler de novo">⟳</button>
                    <span class="kwdep-switch"></span>
                    <span class="kw-ptab-status kwdep-status"></span>
                </div>
                <div class="kw-ptab-body kwdep-body"></div>
            </div>`;
        st.el = container;
        el('.kwdep-project').addEventListener('change', (e) => { st.project = e.target.value; loadInfo(); });
        el('.kwdep-reload').addEventListener('click', () => loadProjects());
        el('.kwdep-switch').addEventListener('click', (e) => {
            const b = e.target.closest('[data-tool]');
            if (!b || b.dataset.tool === st.tool) return;
            st.tool = b.dataset.tool;
            st.filter = 'all';
            render();
        });
        el('.kwdep-body').addEventListener('click', async (e) => {
            const t = e.target;
            if (t.closest('.kwdep-check')) return checkOutdated();
            const f = t.closest('[data-filter]');
            if (f && !f.disabled) { st.filter = f.dataset.filter; render(); return; }
            const tool = st.tool;
            const name = tool === 'composer' ? 'composer' : 'npm';
            const w = t.closest('[data-what]');
            if (w) {
                const what = w.dataset.what;
                if (what === 'update' && !(await KodeWeb.confirm(`Rodar "${name} update" em ${label()}? Todas as dependências sobem até onde o ${tool === 'composer' ? 'composer.json' : 'package.json'} deixa, e o arquivo de lock muda.`))) return;
                return run({ what }, `${name} ${what}`);
            }
            const s = t.closest('[data-script]');
            if (s) {
                const script = s.dataset.script;
                if (LONG.test(script) && !(await KodeWeb.confirm(`"${script}" costuma ficar rodando (servidor ou watcher). Aqui ele para no tempo limite (${KodeWeb.settings(P, DEFAULTS).timeout} s) e a saída só aparece no fim. Para deixar rodando, use o terminal. Rodar assim mesmo?`))) return;
                return run({ what: 'script', script }, tool === 'composer' ? `composer run-script ${script}` : `npm run ${script}`);
            }
            const u = t.closest('[data-update]');
            if (u) {
                const pkg = u.dataset.update;
                if (!(await KodeWeb.confirm(`Atualizar ${pkg} em ${label()}? O arquivo de lock muda.`))) return;
                return run({ what: 'update', package: pkg }, `${name} update ${pkg}`);
            }
        });
        loadProjects();
    }

    KodeWeb.addTab(P, { title: '📦 Dependências', render: renderTab });
    const open = (project) => {
        if (st.el) {
            KodeWeb.openTab(P);
            if (project !== undefined) loadProjects(project);
        } else {
            if (project !== undefined) st.project = project;
            KodeWeb.openTab(P);
        }
    };
    KodeWeb.addButton('header', { icon: '📦', label: 'Composer e npm', onClick: () => open() });
    KodeWeb.addCommand({ id: 'deps.open', title: 'Composer e npm: dependências do projeto', run: () => open() });
    KodeWeb.addFileMenu({
        id: 'deps.file', icon: '📦', label: 'Ver dependências e scripts',
        when: (path, isDir, name) => !isDir && /^(composer|package)\.json$/i.test(name),
        run: (path, isDir, name) => {
            const rel = String(path).replace(/\\/g, '/').replace(/^\/+/, '');
            st.tool = /^package/i.test(name) ? 'npm' : 'composer';
            open(rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
        }
    });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'timeout', label: 'Tempo limite dos comandos (segundos)', type: 'number', min: 20, max: 900, help: 'install, update e a consulta das desatualizadas usam a internet e podem demorar.' }
    ], DEFAULTS));
})();
