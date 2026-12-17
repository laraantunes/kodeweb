// .env lado a lado: keys missing from .env, keys only in .env and different values,
// secrets hidden until clicked.
(function () {
    if (!window.KodeWeb) return;
    const P = 'env_compare';
    const DEFAULTS = { example: '.env.example', secret: 'KEY, SECRET, PASSWORD, PASS, TOKEN, SALT, PRIVATE, CREDENTIAL, DSN, AUTH' };
    const STATUS = { missing: 'Falta no .env', extra: 'Só no .env', diff: 'Valor diferente', same: 'Igual' };
    const st = { el: null, project: null, data: null, filter: 'problems' };

    function el(s) { return st.el.querySelector(s); }

    function isSecret(key) {
        const words = String(KodeWeb.settings(P, DEFAULTS).secret || '').split(/[,\s]+/).filter(Boolean).map(w => w.toUpperCase());
        const k = key.toUpperCase();
        return words.some(w => k.includes(w));
    }

    function cell(value, key, path, line) {
        if (value === null) return '<td class="kwenv-none">—</td>';
        const shown = value === '' ? '<span class="kwenv-empty">(vazio)</span>' : KodeWeb.escape(value);
        const secret = value !== '' && isSecret(key);
        return `<td class="kwenv-val${secret ? ' kwenv-secret' : ''}" data-path="${KodeWeb.escape(path)}" data-line="${line}" title="${secret ? 'Clique para mostrar' : 'Clique para abrir na linha ' + line}">`
            + (secret ? `<span class="kwenv-mask">••••••••</span><span class="kwenv-real">${shown}</span>` : shown) + '</td>';
    }

    function render() {
        const d = st.data;
        const body = el('.kwenv-body');
        if (!d) return;
        const counts = { missing: 0, extra: 0, diff: 0, same: 0 };
        d.rows.forEach(r => counts[r.status]++);
        el('.kwenv-summary').innerHTML = [
            ['problems', `Diferenças (${counts.missing + counts.extra + counts.diff})`],
            ['missing', `Faltam no .env (${counts.missing})`],
            ['extra', `Só no .env (${counts.extra})`],
            ['diff', `Valor diferente (${counts.diff})`],
            ['all', `Todas (${d.rows.length})`]
        ].map(([k, l]) => `<button type="button" class="btn btn-sm${st.filter === k ? ' active' : ''}" data-filter="${k}">${l}</button>`).join('');
        el('.kwenv-add').classList.toggle('hidden', !(d.has_example && (counts.missing || !d.has_env)));
        el('.kwenv-add').textContent = d.has_env ? (counts.missing === 1 ? "➕ Copiar a chave que falta para o .env" : `➕ Copiar as ${counts.missing} chaves que faltam para o .env`) : `➕ Criar o .env a partir do ${d.example}`;

        const rows = d.rows.filter(r => st.filter === 'all' || (st.filter === 'problems' ? r.status !== 'same' : r.status === st.filter));
        const notes = [];
        if (!d.has_env) notes.push('Este projeto ainda não tem .env.');
        if (!d.has_example) notes.push(`Este projeto não tem ${d.example}.`);
        if (!rows.length) {
            body.innerHTML = (notes.length ? `<div class="kw-ptab-empty">${notes.join(' ')}</div>` : '') + '<div class="kw-ptab-empty">Nada aqui: as chaves batem.</div>';
            return;
        }
        body.innerHTML = (notes.length ? `<div class="kwenv-note">${notes.join(' ')}</div>` : '') + `
            <table class="kwenv-table">
                <thead><tr><th>Chave</th><th>.env</th><th>${KodeWeb.escape(d.example)}</th><th></th></tr></thead>
                <tbody>${rows.map(r => `<tr class="kwenv-${r.status}">
                    <td class="kwenv-key">${KodeWeb.escape(r.key)}</td>
                    ${cell(r.env, r.key, d.env_path, r.env_line)}
                    ${cell(r.example, r.key, d.example_path, r.example_line)}
                    <td><span class="kwenv-status">${STATUS[r.status]}</span></td>
                </tr>`).join('')}</tbody>
            </table>`;
    }

    async function compare() {
        if (st.project === null) return;
        el('.kwenv-body').innerHTML = '<div class="kw-ptab-empty">Lendo…</div>';
        try {
            st.data = await KodeWeb.api(P, 'compare', { project: st.project });
            render();
        } catch (err) {
            st.data = null;
            el('.kwenv-summary').innerHTML = '';
            el('.kwenv-add').classList.add('hidden');
            el('.kwenv-body').innerHTML = `<div class="kw-ptab-empty" style="color: var(--accent-error)">${KodeWeb.escape(err.message)}</div>`;
        }
    }

    async function loadProjects(prefer) {
        const select = el('.kwenv-project');
        try {
            const res = await KodeWeb.api(P, 'projects');
            select.innerHTML = res.projects.map(p => `<option value="${KodeWeb.escape(p)}">${KodeWeb.escape(p === '' ? res.workspace + ' (raiz)' : p)}</option>`).join('')
                || '<option value="">Nenhum projeto com .env</option>';
            if (prefer !== undefined && !res.projects.includes(prefer)) {
                const o = document.createElement('option');
                o.value = prefer;
                o.textContent = prefer || res.workspace + ' (raiz)';
                select.appendChild(o);
                res.projects.push(prefer);
            }
            let saved = null;
            try { saved = localStorage.getItem('kodeweb_env_project'); } catch (e) {}
            const pick = [prefer, st.project, saved].find(p => p !== null && p !== undefined && res.projects.includes(p));
            st.project = pick !== undefined ? pick : (res.projects.length ? res.projects[0] : null);
            if (st.project !== null) select.value = st.project;
            compare();
        } catch (err) {
            KodeWeb.toast(err.message, 'error');
        }
    }

    function renderTab(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">🔑 .env lado a lado</span>
                    <select class="form-input kwenv-project" title="Projeto"></select>
                    <button type="button" class="btn btn-sm kwenv-reload" title="Ler de novo">⟳</button>
                    <span class="kwenv-summary"></span>
                    <button type="button" class="btn btn-sm btn-primary kwenv-add hidden"></button>
                </div>
                <div class="kw-ptab-body kwenv-body"></div>
            </div>`;
        st.el = container;
        el('.kwenv-project').addEventListener('change', (e) => {
            st.project = e.target.value;
            try { localStorage.setItem('kodeweb_env_project', st.project); } catch (er) {}
            compare();
        });
        el('.kwenv-reload').addEventListener('click', compare);
        el('.kwenv-summary').addEventListener('click', (e) => {
            const b = e.target.closest('[data-filter]');
            if (!b) return;
            st.filter = b.dataset.filter;
            render();
        });
        el('.kwenv-add').addEventListener('click', async () => {
            const d = st.data;
            const missing = d.rows.filter(r => r.status === 'missing').map(r => r.key);
            const msg = d.has_env
                ? `Copiar ${missing.length} chave${missing.length === 1 ? '' : 's'} do ${d.example} para o fim do .env, com os valores do exemplo? (${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''})`
                : `Criar o .env como cópia do ${d.example}?`;
            if (!(await KodeWeb.confirm(msg))) return;
            try {
                const res = await KodeWeb.api(P, 'add_missing', { project: st.project, keys: missing });
                KodeWeb.toast(res.created ? '.env criado a partir do exemplo.' : `${res.added} chave${res.added === 1 ? '' : 's'} adicionada${res.added === 1 ? '' : 's'} ao .env.`, 'success');
                if (state.openTabs[d.env_path] && typeof reloadTabFromDisk === 'function' && !state.openTabs[d.env_path].isDirty) reloadTabFromDisk(d.env_path);
                compare();
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            }
        });
        el('.kwenv-body').addEventListener('click', (e) => {
            const td = e.target.closest('.kwenv-val');
            if (!td) return;
            if (td.classList.contains('kwenv-secret') && !td.classList.contains('shown')) {
                td.classList.add('shown');
                td.title = 'Clique de novo para abrir na linha ' + td.dataset.line;
                return;
            }
            KodeWeb.openAt(td.dataset.path, parseInt(td.dataset.line, 10));
        });
        loadProjects(st.pending);
        st.pending = undefined;
    }

    KodeWeb.addTab(P, { title: '🔑 .env', render: renderTab });
    const open = (project) => {
        if (st.el) {
            KodeWeb.openTab(P);
            if (project !== undefined) loadProjects(project);
        } else {
            st.pending = project;
            KodeWeb.openTab(P);
        }
    };
    KodeWeb.addButton('header', { icon: '🔑', label: '.env lado a lado', onClick: () => open() });
    KodeWeb.addCommand({ id: 'env_compare.open', title: '.env: comparar com o .env.example', run: () => open() });
    KodeWeb.addFileMenu({
        id: 'env_compare.file', icon: '🔑', label: 'Comparar .env com o exemplo',
        when: (path, isDir, name) => !isDir && /^\.env(\..+)?$/.test(name),
        run: (path) => {
            const dir = String(path).replace(/\\/g, '/').replace(/\/?[^/]*$/, '');
            open(dir);
        }
    });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'example', label: 'Arquivo de exemplo', type: 'text', placeholder: '.env.example' },
        { key: 'secret', label: 'Ocultar valores de chaves que contenham', type: 'text', help: 'Separadas por vírgula. Esses valores aparecem como •••• até você clicar.' }
    ], DEFAULTS));
})();
