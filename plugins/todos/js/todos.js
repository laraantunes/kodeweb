// TODO e FIXME: the workspace's TODO/FIXME/HACK/XXX comments, grouped by file, through
// the IDE's content search (files_search).
(function () {
    if (!window.KodeWeb) return;
    const P = 'todos';
    const DEFAULTS = { tags: 'TODO, FIXME, HACK, XXX', exclude: 'storage, public/build, bootstrap/cache, *.min.js, *.min.css, *.map, *.lock' };
    const st = { el: null, folder: '', results: [], off: new Set() };

    function el(s) { return st.el.querySelector(s); }
    function tags() {
        return String(KodeWeb.settings(P, DEFAULTS).tags || '').split(/[,\s]+/).map(t => t.trim()).filter(t => /^[A-Za-z0-9_]+$/.test(t));
    }

    async function scan() {
        const list = tags();
        if (!list.length) {
            el('.kwtodo-body').innerHTML = '<div class="kw-ptab-empty">Nenhuma marcação configurada.</div>';
            return;
        }
        el('.kwtodo-body').innerHTML = '<div class="kw-ptab-empty">Procurando…</div>';
        el('.kwtodo-status').textContent = '';
        const fd = new FormData();
        fd.append('action', 'files_search');
        // Case-sensitive on purpose: "todo" is also a Portuguese word.
        fd.append('query', '\\b(' + list.join('|') + ')\\b');
        fd.append('regex', '1');
        fd.append('case', '1');
        fd.append('word', '0');
        fd.append('include', st.folder ? st.folder.replace(/\/+$/, '') + '/**' : '');
        fd.append('exclude', KodeWeb.settings(P, DEFAULTS).exclude || '');
        try {
            const res = await fetch(getApiUrl('files_search'), { method: 'POST', body: fd });
            const data = await res.json();
            if (!data.success) throw new Error(data.message);
            st.results = data.results;
            st.truncated = data.truncated;
            render();
        } catch (err) {
            el('.kwtodo-body').innerHTML = `<div class="kw-ptab-empty" style="color: var(--accent-error)">${KodeWeb.escape(err.message)}</div>`;
        }
    }

    function tagOf(m) {
        const r = m.ranges[0];
        return r ? Array.from(m.text).slice(r[0], r[0] + r[1]).join('') : '';
    }

    function render() {
        const counts = {};
        st.results.forEach(f => f.matches.forEach(m => { const t = tagOf(m); counts[t] = (counts[t] || 0) + 1; }));
        el('.kwtodo-tags').innerHTML = tags().map(t => `<button type="button" class="btn btn-sm${st.off.has(t) ? ' off' : ''}" data-tag="${t}"><span class="kwtodo-tag kwtodo-tag-${t}">${t}</span> ${counts[t] || 0}</button>`).join('');
        const body = el('.kwtodo-body');
        let total = 0;
        const html = st.results.map(f => {
            const items = f.matches.filter(m => !st.off.has(tagOf(m)));
            if (!items.length) return '';
            total += items.length;
            const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
            return `<div class="kwtodo-file" title="${KodeWeb.escape(f.path)}">${KodeWeb.escape(f.name)} <span class="kwtodo-dir">${KodeWeb.escape(dir)}</span> <span class="kw-pill">${items.length}</span></div>
                <div class="kwtodo-items">${items.map(m => {
                    const tag = tagOf(m);
                    const r = m.ranges[0] || [0, 0];
                    const after = Array.from(m.text).slice(r[0] + r[1]).join('').replace(/^[\s:(\-\])]+/, '').replace(/\s*(\*\/|-->|#}|--}})\s*$/, '');
                    return `<div class="kwtodo-item" data-path="${KodeWeb.escape(f.path)}" data-line="${m.line}" data-col="${r[0]}"><span class="kwtodo-line">${m.line}</span><span class="kwtodo-tag kwtodo-tag-${KodeWeb.escape(tag)}">${KodeWeb.escape(tag)}</span><span class="kwtodo-text">${KodeWeb.escape(after.trim() || m.text.trim())}</span>${KodeWeb.lizta ? `<button type="button" class="kwtodo-lizta" title="Criar item no Lizta" data-text="${KodeWeb.escape(m.text)}"><img src="${KodeWeb.escape(KodeWeb.lizta.icon)}" alt="Lizta"></button>` : ''}</div>`;
                }).join('')}</div>`;
        }).join('');
        body.innerHTML = html || '<div class="kw-ptab-empty">Nenhuma marcação encontrada. 🎉</div>';
        el('.kwtodo-status').textContent = `${total} em ${st.results.length} arquivo${st.results.length === 1 ? '' : 's'}` + (st.truncated ? ' · busca cortada, escolha uma pasta' : '');
    }

    function renderTab(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">📌 TODO e FIXME</span>
                    <input type="text" class="form-input kwtodo-folder" placeholder="Pasta (vazio = workspace)" spellcheck="false">
                    <button type="button" class="btn btn-sm btn-primary kwtodo-run">🔍 Procurar</button>
                    <span class="kwtodo-tags"></span>
                    <span class="kw-ptab-status kwtodo-status"></span>
                </div>
                <div class="kw-ptab-body kwtodo-body"></div>
            </div>`;
        st.el = container;
        const folder = el('.kwtodo-folder');
        folder.value = st.folder;
        folder.addEventListener('keydown', (e) => { if (e.key === 'Enter') { st.folder = folder.value.trim(); scan(); } });
        el('.kwtodo-run').addEventListener('click', () => { st.folder = folder.value.trim(); scan(); });
        el('.kwtodo-tags').addEventListener('click', (e) => {
            const b = e.target.closest('[data-tag]');
            if (!b) return;
            const t = b.dataset.tag;
            if (st.off.has(t)) st.off.delete(t); else st.off.add(t);
            render();
        });
        el('.kwtodo-body').addEventListener('click', (e) => {
            const lizta = e.target.closest('.kwtodo-lizta');
            if (lizta && KodeWeb.lizta) {
                const row = lizta.closest('.kwtodo-item');
                KodeWeb.lizta.createFrom({ path: row.dataset.path, line: parseInt(row.dataset.line, 10), text: lizta.dataset.text, code: lizta.dataset.text });
                return;
            }
            const item = e.target.closest('.kwtodo-item');
            if (item) {
                KodeWeb.openAt(item.dataset.path, parseInt(item.dataset.line, 10), parseInt(item.dataset.col, 10));
                return;
            }
            const file = e.target.closest('.kwtodo-file');
            if (file) file.classList.toggle('kwtodo-collapsed');
        });
        scan();
    }

    KodeWeb.addTab(P, { title: '📌 TODO', render: renderTab });
    const open = (folder) => {
        if (folder !== undefined) st.folder = folder;
        if (st.el) {
            el('.kwtodo-folder').value = st.folder;
            KodeWeb.openTab(P);
            scan();
        } else {
            KodeWeb.openTab(P);
        }
    };
    KodeWeb.addButton('header', { icon: '📌', label: 'TODO e FIXME', onClick: () => open() });
    KodeWeb.addCommand({ id: 'todos.open', title: 'TODO e FIXME: listar', run: () => open() });
    KodeWeb.addFileMenu({
        id: 'todos.dir', icon: '📌', label: 'Listar TODO e FIXME desta pasta',
        when: (path, isDir) => isDir,
        run: (path) => open(String(path).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    });
    KodeWeb.on('settings:' + P, () => { if (st.el) scan(); });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'tags', label: 'Marcações', type: 'text', help: 'Separadas por vírgula. A busca diferencia maiúsculas, para não pegar a palavra "todo".' },
        { key: 'exclude', label: 'Ignorar', type: 'text', help: 'Pastas e padrões separados por vírgula. vendor, node_modules e .git já ficam de fora.' }
    ], DEFAULTS));
})();
