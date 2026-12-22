// .env lado a lado: compares any two .env* files in a project, can create new .env* files,
// and hides secrets until clicked.
(function () {
    if (!window.KodeWeb) return;
    const P = 'env_compare';
    const DEFAULTS = { example: '.env.example', secret: 'KEY, SECRET, PASSWORD, PASS, TOKEN, SALT, PRIVATE, CREDENTIAL, DSN, AUTH' };
    const st = { el: null, project: null, left: '.env', right: '', files: [], data: null, filter: 'problems', pending: undefined };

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

    function renderFileSelects() {
        const d = st.data;
        const files = Array.isArray(st.files) ? [...st.files] : [];
        const leftSel = el('.kwenv-left');
        const rightSel = el('.kwenv-right');
        const copySel = el('.kwenv-new-copy');
        if (!leftSel || !rightSel) return;

        const leftVal = (d && d.left) || st.left || '.env';
        const rightVal = (d && d.right) || st.right || KodeWeb.settings(P, DEFAULTS).example || '.env.example';

        const options = [...files];
        if (leftVal && !options.includes(leftVal)) options.unshift(leftVal);
        if (rightVal && !options.includes(rightVal)) options.push(rightVal);

        const optHtml = options.map(f => `<option value="${KodeWeb.escape(f)}">${KodeWeb.escape(f)}</option>`).join('');
        leftSel.innerHTML = optHtml;
        rightSel.innerHTML = optHtml;
        leftSel.value = leftVal;
        rightSel.value = rightVal;
        st.left = leftVal;
        st.right = rightVal;

        if (copySel) {
            const prev = copySel.value;
            copySel.innerHTML = '<option value="">Arquivo vazio</option>'
                + files.map(f => `<option value="${KodeWeb.escape(f)}">Copiar de ${KodeWeb.escape(f)}</option>`).join('');
            if (prev && files.includes(prev)) {
                copySel.value = prev;
            } else if (files.includes(leftVal)) {
                copySel.value = leftVal;
            }
        }
    }

    function render() {
        const d = st.data;
        const body = el('.kwenv-body');
        if (!d) return;
        const left = d.left || '.env';
        const right = d.right || d.example || '.env.example';
        const STATUS = {
            missing: `Falta no ${left}`,
            extra: `Só no ${left}`,
            diff: 'Valor diferente',
            same: 'Igual'
        };

        renderFileSelects();

        const counts = { missing: 0, extra: 0, diff: 0, same: 0 };
        d.rows.forEach(r => counts[r.status]++);
        el('.kwenv-summary').innerHTML = [
            ['problems', `Diferenças (${counts.missing + counts.extra + counts.diff})`],
            ['missing', `Faltam no ${KodeWeb.escape(left)} (${counts.missing})`],
            ['extra', `Só no ${KodeWeb.escape(left)} (${counts.extra})`],
            ['diff', `Valor diferente (${counts.diff})`],
            ['all', `Todas (${d.rows.length})`]
        ].map(([k, l]) => `<button type="button" class="btn btn-sm${st.filter === k ? ' active' : ''}" data-filter="${k}">${l}</button>`).join('');

        const canAdd = d.has_example && left !== right && (counts.missing > 0 || !d.has_env);
        el('.kwenv-add').classList.toggle('hidden', !canAdd);
        el('.kwenv-add').textContent = d.has_env
            ? (counts.missing === 1 ? `➕ Copiar a chave que falta para o ${left}` : `➕ Copiar as ${counts.missing} chaves que faltam para o ${left}`)
            : `➕ Criar o ${left} a partir do ${right}`;

        const rows = d.rows.filter(r => st.filter === 'all' || (st.filter === 'problems' ? r.status !== 'same' : r.status === st.filter));
        const notes = [];
        if (!d.has_env) notes.push(`Este projeto ainda não tem ${KodeWeb.escape(left)}.`);
        if (!d.has_example) notes.push(`Este projeto não tem ${KodeWeb.escape(right)}.`);
        if (left === right) notes.push(`Você selecionou o mesmo arquivo (${KodeWeb.escape(left)}) nos dois lados.`);
        if (!rows.length) {
            body.innerHTML = (notes.length ? `<div class="kw-ptab-empty">${notes.join(' ')}</div>` : '') + '<div class="kw-ptab-empty">Nada aqui: as chaves batem.</div>';
            return;
        }
        body.innerHTML = (notes.length ? `<div class="kwenv-note">${notes.join(' ')}</div>` : '') + `
            <table class="kwenv-table">
                <thead><tr><th>Chave</th><th>${KodeWeb.escape(left)}</th><th>${KodeWeb.escape(right)}</th><th></th></tr></thead>
                <tbody>${rows.map(r => `<tr class="kwenv-${r.status}">
                    <td class="kwenv-key">${KodeWeb.escape(r.key)}</td>
                    ${cell(r.env, r.key, d.env_path, r.env_line)}
                    ${cell(r.example, r.key, d.example_path, r.example_line)}
                    <td><span class="kwenv-status">${KodeWeb.escape(STATUS[r.status])}</span></td>
                </tr>`).join('')}</tbody>
            </table>`;
    }

    async function compare() {
        if (st.project === null) return;
        el('.kwenv-body').innerHTML = '<div class="kw-ptab-empty">Lendo…</div>';
        try {
            const payload = { project: st.project };
            if (st.left) payload.left = st.left;
            if (st.right) payload.right = st.right;
            st.data = await KodeWeb.api(P, 'compare', payload);
            st.files = Array.isArray(st.data.files) ? st.data.files : [];
            st.left = st.data.left || '.env';
            st.right = st.data.right || st.data.example || '';
            render();
        } catch (err) {
            st.data = null;
            el('.kwenv-summary').innerHTML = '';
            el('.kwenv-add').classList.add('hidden');
            el('.kwenv-body').innerHTML = `<div class="kw-ptab-empty" style="color: var(--accent-error)">${KodeWeb.escape(err.message)}</div>`;
        }
    }

    async function loadProjects(prefer, preferFile) {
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
            if (preferFile) {
                if (preferFile === '.env') {
                    st.left = '.env';
                    st.right = '';
                } else {
                    st.left = '.env';
                    st.right = preferFile;
                }
            } else {
                st.left = '.env';
                st.right = '';
            }
            compare();
        } catch (err) {
            KodeWeb.toast(err.message, 'error');
        }
    }

    function toggleNewBar(show) {
        const bar = el('.kwenv-new-bar');
        if (!bar) return;
        const open = show === undefined ? bar.classList.contains('hidden') : Boolean(show);
        bar.classList.toggle('hidden', !open);
        if (open) {
            const input = el('.kwenv-new-name');
            if (input) {
                input.value = '';
                input.focus();
            }
        }
    }

    async function createEnvFile() {
        if (st.project === null) return;
        const input = el('.kwenv-new-name');
        const copySel = el('.kwenv-new-copy');
        const raw = (input ? input.value : '').trim();
        if (!raw) {
            KodeWeb.toast('Informe o nome do arquivo (ex.: .env.production).', 'error');
            if (input) input.focus();
            return;
        }
        try {
            const res = await KodeWeb.api(P, 'create_env', {
                project: st.project,
                name: raw,
                copy_from: copySel ? copySel.value : ''
            });
            st.files = Array.isArray(res.files) ? res.files : st.files;
            st.right = res.name;
            toggleNewBar(false);
            KodeWeb.toast(`Arquivo ${res.name} criado e selecionado para comparação.`, 'success');
            if (typeof refreshFileTree === 'function') refreshFileTree();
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
                    <div class="kwenv-pair">
                        <select class="form-input kwenv-left" title="Arquivo da esquerda (base)"></select>
                        <span class="kwenv-vs">vs</span>
                        <select class="form-input kwenv-right" title="Arquivo da direita (comparar com)"></select>
                        <button type="button" class="btn btn-sm kwenv-new-toggle" title="Criar outro arquivo .env neste projeto">➕ Novo .env</button>
                    </div>
                    <button type="button" class="btn btn-sm kwenv-reload" title="Ler de novo">⟳</button>
                    <span class="kwenv-summary"></span>
                    <button type="button" class="btn btn-sm btn-primary kwenv-add hidden"></button>
                </div>
                <div class="kwenv-new-bar hidden">
                    <input type="text" class="form-input kwenv-new-name" placeholder=".env.production, .env.staging, .env.testing…">
                    <select class="form-input kwenv-new-copy" title="Conteúdo inicial">
                        <option value="">Arquivo vazio</option>
                    </select>
                    <button type="button" class="btn btn-sm btn-primary kwenv-new-confirm">Criar e comparar</button>
                    <button type="button" class="btn btn-sm kwenv-new-cancel">Cancelar</button>
                </div>
                <div class="kw-ptab-body kwenv-body"></div>
            </div>`;
        st.el = container;
        el('.kwenv-project').addEventListener('change', (e) => {
            st.project = e.target.value;
            st.left = '.env';
            st.right = '';
            toggleNewBar(false);
            try { localStorage.setItem('kodeweb_env_project', st.project); } catch (er) {}
            compare();
        });
        el('.kwenv-left').addEventListener('change', (e) => {
            st.left = e.target.value;
            compare();
        });
        el('.kwenv-right').addEventListener('change', (e) => {
            st.right = e.target.value;
            compare();
        });
        el('.kwenv-new-toggle').addEventListener('click', () => toggleNewBar());
        el('.kwenv-new-cancel').addEventListener('click', () => toggleNewBar(false));
        el('.kwenv-new-confirm').addEventListener('click', createEnvFile);
        el('.kwenv-new-name').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); createEnvFile(); }
            if (e.key === 'Escape') { e.preventDefault(); toggleNewBar(false); }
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
            const left = d.left || '.env';
            const right = d.right || d.example || '.env.example';
            const missing = d.rows.filter(r => r.status === 'missing').map(r => r.key);
            const msg = d.has_env
                ? `Copiar ${missing.length} chave${missing.length === 1 ? '' : 's'} do ${right} para o fim do ${left}, com os valores do ${right}? (${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''})`
                : `Criar o ${left} como cópia do ${right}?`;
            if (!(await KodeWeb.confirm(msg))) return;
            try {
                const res = await KodeWeb.api(P, 'add_missing', { project: st.project, left, right, keys: missing });
                KodeWeb.toast(res.created ? `${left} criado a partir do ${right}.` : `${res.added} chave${res.added === 1 ? '' : 's'} adicionada${res.added === 1 ? '' : 's'} ao ${left}.`, 'success');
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
        const pending = st.pending;
        st.pending = undefined;
        loadProjects(pending ? pending.project : undefined, pending ? pending.file : undefined);
    }

    KodeWeb.addTab(P, { title: '🔑 .env', render: renderTab });
    const open = (project, file) => {
        if (st.el) {
            KodeWeb.openTab(P);
            if (project !== undefined) loadProjects(project, file);
        } else {
            st.pending = project !== undefined ? { project, file } : undefined;
            KodeWeb.openTab(P);
        }
    };
    KodeWeb.addButton('header', { icon: '🔑', label: '.env lado a lado', onClick: () => open() });
    KodeWeb.addCommand({ id: 'env_compare.open', title: '.env: comparar arquivos .env lado a lado', run: () => open() });
    KodeWeb.addFileMenu({
        id: 'env_compare.file', icon: '🔑', label: 'Comparar .env lado a lado',
        when: (path, isDir, name) => !isDir && /^\.env(\..+)?$/.test(name),
        run: (path, isDir, name) => {
            const dir = String(path).replace(/\\/g, '/').replace(/\/?[^/]*$/, '');
            open(dir, name);
        }
    });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'example', label: 'Arquivo de comparação padrão', type: 'text', placeholder: '.env.example' },
        { key: 'secret', label: 'Ocultar valores de chaves que contenham', type: 'text', help: 'Separadas por vírgula. Esses valores aparecem como •••• até você clicar.' }
    ], DEFAULTS));
})();
