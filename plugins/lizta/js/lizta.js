// Lizta: creates Lizta items from a TODO, a line or a selection (with a link back to the file
// and line in the IDE) and lists the items of each project's list in a tab. The token stays
// encrypted on the IDE server (api.php); the browser only talks to the IDE.
(function () {
    if (!window.KodeWeb) return;
    const P = 'lizta';
    const DEFAULTS = { url: 'https://lizta.laralabs.dev', link: true, snippet: true, show_done: false, lists: {} };
    const st = { el: null, auth: null, lists: null, project: '', listUuid: '', tasks: [], seq: 0 };
    const esc = (s) => KodeWeb.escape(s == null ? '' : String(s));
    const ICON = KodeWeb.asset(P, 'img/lizta.svg');
    const logo = (cls) => `<img class="kwlz-logo${cls ? ' ' + cls : ''}" src="${ICON}" alt="">`;

    const settings = () => KodeWeb.settings(P, DEFAULTS);
    const call = async (method, path, body, query, background) =>
        (await KodeWeb.api(P, 'call', { method, path, body, query }, { background: !!background })).data;

    async function authStatus(force) {
        if (!st.auth || force) st.auth = await KodeWeb.api(P, 'status', {}, { background: true });
        return st.auth;
    }

    async function loadLists(force) {
        if (!st.lists || force) {
            const data = await call('GET', 'lists', null, null, true);
            // Checklists and shopping lists are not where code tasks go, but they stay available.
            st.lists = data.lists || [];
        }
        return st.lists;
    }

    // The project is the first folder of the file's path in the workspace.
    function projectOf(path) {
        if (!path || path.includes('://')) return '';
        const p = String(path).replace(/\\/g, '/').replace(/^\/+/, '');
        return p.includes('/') ? p.split('/')[0] : '';
    }

    // The plugin tab itself has no file: the project is the one of the last code tab seen.
    function activeProject() {
        const t = KodeWeb.activeTab();
        if (t && !t.isLocal && !t.isNew && projectOf(t.path)) st.lastProject = projectOf(t.path);
        return st.lastProject || st.project || '';
    }

    const listFor = (project) => (settings().lists || {})[project || '*'] || '';

    async function rememberList(project, uuid) {
        const s = settings();
        const lists = Object.assign({}, s.lists || {});
        if (lists[project || '*'] === uuid) return;
        lists[project || '*'] = uuid;
        await KodeWeb.saveSettings(P, Object.assign({}, s, { lists }));
    }

    function listOptions(selected) {
        const groups = {};
        (st.lists || []).forEach(l => { (groups[l.group_name || 'Sem grupo'] = groups[l.group_name || 'Sem grupo'] || []).push(l); });
        return '<option value="">Escolha a lista…</option>' + Object.entries(groups).map(([g, ls]) =>
            `<optgroup label="${esc(g)}">${ls.map(l => `<option value="${esc(l.uuid)}"${l.uuid === selected ? ' selected' : ''}>${esc(l.name)}${l.open_tasks_count ? ' (' + l.open_tasks_count + ')' : ''}</option>`).join('')}</optgroup>`
        ).join('');
    }

    // --- connection form (tab when not connected, and Opções › Plugins › Lizta) ---

    function connectForm(container, onDone) {
        const s = settings();
        const a = st.auth || {};
        container.innerHTML = `
            <form class="kwlz-connect">
                <div class="form-group">
                    <label class="form-label">Endereço do Lizta</label>
                    <input type="text" class="form-input kwlz-url" spellcheck="false" placeholder="https://lizta.laralabs.dev">
                </div>
                <div class="form-group">
                    <label class="form-label">Token de acesso</label>
                    <input type="password" class="form-input kwlz-token" autocomplete="off" spellcheck="false"
                        placeholder="${a.configured ? 'Salvo: lzt_…' + esc(a.hint) + ' (deixe vazio para manter)' : 'lzt_…'}">
                    <div class="kw-plugin-option-help">No Lizta: menu do perfil › Preferências › Tokens de acesso › Criar. O token fica criptografado no servidor da IDE.</div>
                </div>
                <div class="kwlz-connect-status">${a.configured && a.user ? 'Conectado como <strong>' + esc(a.user.name) + '</strong> (' + esc(a.user.email) + ').' : ''}</div>
                <div class="form-actions">
                    ${a.configured ? '<button type="button" class="btn btn-sm kwlz-forget">Desconectar</button>' : ''}
                    <button type="submit" class="btn btn-sm btn-primary">${a.configured ? 'Salvar e testar' : 'Conectar'}</button>
                </div>
            </form>`;
        container.querySelector('.kwlz-url').value = a.url || s.url || DEFAULTS.url;
        const form = container.querySelector('form');
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = form.querySelector('[type=submit]');
            btn.disabled = true;
            try {
                const r = await KodeWeb.api(P, 'save', { url: form.querySelector('.kwlz-url').value, token: form.querySelector('.kwlz-token').value });
                st.auth = { configured: true, url: r.url, hint: r.hint, user: r.user };
                st.lists = null;
                KodeWeb.toast('Lizta conectado como ' + r.user.name + '.', 'success');
                if (onDone) onDone(); else connectForm(container);
                if (st.el) renderTab(st.el);
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            } finally {
                btn.disabled = false;
            }
        });
        const forget = container.querySelector('.kwlz-forget');
        if (forget) forget.addEventListener('click', async () => {
            if (!(await KodeWeb.confirm('Desconectar o Lizta? O token salvo na IDE é apagado (no Lizta ele continua valendo até ser revogado).'))) return;
            await KodeWeb.api(P, 'forget');
            st.auth = { configured: false };
            st.lists = null;
            connectForm(container, onDone);
            if (st.el) renderTab(st.el);
        });
    }

    // --- the tab ---------------------------------------------------------------

    function el(s) { return st.el.querySelector(s); }

    async function renderTab(container) {
        st.el = container;
        container.innerHTML = '<div class="kw-ptab"><div class="kw-ptab-body"><div class="kw-ptab-empty">Carregando…</div></div></div>';
        let auth;
        try {
            auth = await authStatus();
        } catch (err) {
            container.querySelector('.kw-ptab-empty').textContent = err.message;
            return;
        }
        if (!auth.configured) {
            container.innerHTML = `<div class="kw-ptab"><div class="kw-ptab-body kwlz-setup">
                <h3>${logo()} Conectar ao Lizta</h3>
                <p>Crie um token no Lizta (menu do perfil › Preferências › Tokens de acesso) e cole aqui. Depois é possível criar itens a partir de um TODO, de uma linha ou de um trecho selecionado (Ctrl+Alt+L) e acompanhar a lista de cada projeto nesta aba.</p>
                <div class="kwlz-setup-form"></div></div></div>`;
            connectForm(container.querySelector('.kwlz-setup-form'));
            return;
        }
        st.project = activeProject();
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">${logo()} Lizta</span>
                    <span class="kwlz-project" title="Projeto: a primeira pasta do arquivo aberto. Cada projeto lembra a sua lista."></span>
                    <select class="form-input kwlz-list"></select>
                    <label class="kw-check kwlz-done"><input type="checkbox"> <span>Feitos</span></label>
                    <button type="button" class="btn btn-sm kwlz-refresh" title="Atualizar">↻</button>
                    <a class="btn btn-sm kwlz-open" target="_blank" rel="noopener" title="Abrir a lista no Lizta">↗ Lizta</a>
                    <span class="kw-ptab-status kwlz-status"></span>
                </div>
                <form class="kwlz-add">
                    <input type="text" class="form-input kwlz-add-title" maxlength="255" placeholder="Novo item… (Enter cria na lista)">
                </form>
                <div class="kw-ptab-body kwlz-body"></div>
            </div>`;
        el('.kwlz-done input').checked = !!settings().show_done;
        el('.kwlz-list').addEventListener('change', async (e) => {
            st.listUuid = e.target.value;
            await rememberList(st.project, st.listUuid);
            loadTasks();
        });
        el('.kwlz-done input').addEventListener('change', async (e) => {
            await KodeWeb.saveSettings(P, Object.assign({}, settings(), { show_done: e.target.checked }));
            loadTasks();
        });
        el('.kwlz-refresh').addEventListener('click', async () => { st.lists = null; await fillLists(); loadTasks(); });
        el('.kwlz-add').addEventListener('submit', async (e) => {
            e.preventDefault();
            const input = el('.kwlz-add-title');
            const title = input.value.trim();
            if (!title || !st.listUuid) return;
            input.disabled = true;
            try {
                await call('POST', `lists/${st.listUuid}/tasks`, { title });
                input.value = '';
                loadTasks();
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            } finally {
                input.disabled = false;
                input.focus();
            }
        });
        el('.kwlz-body').addEventListener('click', onBodyClick);
        await fillLists();
        loadTasks();
    }

    async function fillLists() {
        const sel = el('.kwlz-list');
        try {
            await loadLists();
        } catch (err) {
            el('.kwlz-body').innerHTML = `<div class="kw-ptab-empty kwlz-error">${esc(err.message)}</div>`;
            return;
        }
        st.listUuid = listFor(st.project);
        if (st.listUuid && !st.lists.some(l => l.uuid === st.listUuid)) st.listUuid = '';
        sel.innerHTML = listOptions(st.listUuid);
        el('.kwlz-project').textContent = st.project ? '📁 ' + st.project : '';
    }

    async function loadTasks() {
        const body = el('.kwlz-body');
        const list = (st.lists || []).find(l => l.uuid === st.listUuid);
        el('.kwlz-open').href = list ? list.url : '#';
        el('.kwlz-open').classList.toggle('hidden', !list);
        el('.kwlz-add').classList.toggle('hidden', !list);
        if (!list) {
            body.innerHTML = `<div class="kw-ptab-empty">${st.project ? 'Escolha a lista do projeto <strong>' + esc(st.project) + '</strong>: a IDE lembra a escolha.' : 'Escolha uma lista.'}</div>`;
            el('.kwlz-status').textContent = '';
            return;
        }
        const seq = ++st.seq;
        el('.kwlz-status').textContent = 'Carregando…';
        try {
            const query = { limit: 100 };
            if (!settings().show_done) query.is_completed = 0;
            const data = await call('GET', `lists/${list.uuid}/tasks`, null, query, true);
            if (seq !== st.seq) return;
            st.tasks = data.tasks || [];
            renderTasks();
        } catch (err) {
            if (seq !== st.seq) return;
            body.innerHTML = `<div class="kw-ptab-empty kwlz-error">${esc(err.message)}</div>`;
            el('.kwlz-status').textContent = '';
        }
    }

    // "#open=<absolute path>&line=N" links (made by this plugin) point back to a file.
    function codeLink(url) {
        const m = /#(.*)$/.exec(url || '');
        if (!m) return null;
        const h = new URLSearchParams(m[1]);
        const abs = h.get('open');
        return abs ? { abs, line: parseInt(h.get('line') || '0', 10) || 0 } : null;
    }

    function dueBadge(date) {
        if (!date) return '';
        const today = new Date().toISOString().slice(0, 10);
        const [y, mo, d] = date.split('-');
        const cls = date < today ? ' late' : date === today ? ' today' : '';
        return `<span class="kwlz-due${cls}" title="Prazo">${d}/${mo}${y !== today.slice(0, 4) ? '/' + y.slice(2) : ''}</span>`;
    }

    function renderTasks() {
        const body = el('.kwlz-body');
        const open = st.tasks.filter(t => !t.is_completed).length;
        el('.kwlz-status').textContent = `${open} aberto${open === 1 ? '' : 's'}` + (st.tasks.length >= 100 ? ' · mostrando 100' : '');
        if (!st.tasks.length) {
            body.innerHTML = '<div class="kw-ptab-empty">Nenhum item aberto nesta lista. 🎉</div>';
            return;
        }
        body.innerHTML = st.tasks.map(t => {
            const code = codeLink(t.link_url);
            const file = code ? code.abs.split('/').pop() + (code.line ? ':' + code.line : '') : '';
            const status = t.status_label && !['A fazer', 'Feito'].includes(t.status_label) ? `<span class="kwlz-status-pill">${esc(t.status_label)}</span>` : '';
            return `<div class="kwlz-item${t.is_completed ? ' done' : ''}" data-id="${t.id}">
                <input type="checkbox" class="kwlz-toggle" ${t.is_completed ? 'checked' : ''} title="${t.is_completed ? 'Reabrir' : 'Concluir'}">
                <span class="kwlz-title">${esc(t.title)}</span>
                ${status}${dueBadge(t.due_date)}
                ${(t.tags || []).map(g => `<span class="kwlz-tag">#${esc(g)}</span>`).join('')}
                ${t.comments_count ? `<span class="kwlz-meta" title="Comentários">💬 ${t.comments_count}</span>` : ''}
                ${code ? `<button type="button" class="kwlz-file" data-abs="${esc(code.abs)}" data-line="${code.line}" title="${esc(code.abs)}">📄 ${esc(file)}</button>` : ''}
                <a class="kwlz-ext" href="${esc(t.url || '#')}" target="_blank" rel="noopener" title="Abrir no Lizta">↗</a>
            </div>`;
        }).join('');
    }

    async function onBodyClick(e) {
        const fileBtn = e.target.closest('.kwlz-file');
        if (fileBtn) {
            try {
                await KodeWeb.openAbsolute(fileBtn.dataset.abs, parseInt(fileBtn.dataset.line, 10) || 0);
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            }
            return;
        }
        const box = e.target.closest('.kwlz-toggle');
        if (box) {
            const row = box.closest('.kwlz-item');
            box.disabled = true;
            try {
                await call('POST', `tasks/${row.dataset.id}/toggle`);
                const t = st.tasks.find(x => String(x.id) === row.dataset.id);
                if (t) t.is_completed = !t.is_completed;
                if (t && t.is_completed && !settings().show_done) st.tasks = st.tasks.filter(x => x !== t);
                renderTasks();
            } catch (err) {
                box.checked = !box.checked;
                box.disabled = false;
                KodeWeb.toast(err.message, 'error');
            }
        }
    }

    function openTab() {
        activeProject();
        KodeWeb.openTab(P);
    }

    // Showing the tab again after working in another project switches to that project's list.
    function onShow() {
        if (st.el && st.auth && st.auth.configured && activeProject() !== st.project) renderTab(st.el);
    }

    // --- create an item from the code -----------------------------------------

    const TODO_RE = /\b(TODO|FIXME|HACK|XXX)\b[\s:(\-\])]*(.*)$/;

    function cleanComment(text) {
        return String(text || '').replace(/\s*(\*\/|-->|#}|--}})\s*$/, '').replace(/^\s*(\/\/+|#+|\/?\*+|<!--|\{\{--|--)\s*/, '').trim();
    }

    // ctx: { path, line (1-based), text (the line), code (selection or line) }
    async function createFrom(ctx) {
        let auth;
        try { auth = await authStatus(); } catch (err) { KodeWeb.toast(err.message, 'error'); return; }
        if (!auth.configured) {
            KodeWeb.toast('Conecte o Lizta primeiro: cole o token na aba do Lizta.', 'info');
            openTab();
            return;
        }
        try { await loadLists(); } catch (err) { KodeWeb.toast(err.message, 'error'); return; }

        const s = settings();
        const project = projectOf(ctx.path) || activeProject();
        const todo = TODO_RE.exec(ctx.text || '');
        let title = todo ? cleanComment(todo[2]) : '';
        if (!title && ctx.code) title = cleanComment(String(ctx.code).split('\n').find(l => l.trim()) || '');
        title = title.slice(0, 200);

        const lang = ctx.path ? (ctx.path.split('.').pop() || '').toLowerCase() : '';
        const where = ctx.path ? '`' + ctx.path + (ctx.line ? ':' + ctx.line : '') + '`' : '';
        const parts = [];
        if (where) parts.push('Arquivo: ' + where);
        if (s.snippet && ctx.code && ctx.code.trim()) parts.push('```' + lang + '\n' + ctx.code.replace(/\s+$/, '') + '\n```');
        const description = parts.join('\n\n');

        let link = '';
        if (s.link && ctx.path && !ctx.path.includes('://')) {
            try {
                const r = await KodeWeb.api(P, 'abs_path', { path: ctx.path }, { background: true });
                const base = location.origin + location.pathname.replace(/index\.php$/, '');
                link = base + '#open=' + encodeURIComponent(r.abs) + (ctx.line ? '&line=' + ctx.line : '');
            } catch (e) { /* a file not saved in the workspace: no link */ }
        }

        let modal = document.getElementById('kw-lizta-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.className = 'modal-overlay';
            modal.id = 'kw-lizta-modal';
            document.body.appendChild(modal);
        }
        modal.innerHTML = `
            <div class="modal-content kwlz-modal">
                <h3 class="modal-header">${logo()} Novo item no Lizta</h3>
                <form>
                    <div class="form-group">
                        <label class="form-label">Lista${project ? ' <span class="kwlz-muted">· projeto ' + esc(project) + '</span>' : ''}</label>
                        <select class="form-input kwlz-m-list" required>${listOptions(listFor(project))}</select>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Título</label>
                        <input type="text" class="form-input kwlz-m-title" maxlength="255" required>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Descrição</label>
                        <textarea class="form-input kwlz-m-desc" rows="7" spellcheck="false"></textarea>
                    </div>
                    ${link ? '<label class="kw-check kwlz-m-linkrow"><input type="checkbox" class="kwlz-m-link" checked> <span>Link de volta para o arquivo e a linha na IDE</span></label>' : ''}
                    <div class="form-actions">
                        <button type="button" class="btn kwlz-m-cancel">Cancelar</button>
                        <button type="submit" class="btn btn-primary">Criar item</button>
                    </div>
                </form>
            </div>`;
        modal.querySelector('.kwlz-m-title').value = title;
        modal.querySelector('.kwlz-m-desc').value = description;
        const close = () => modal.classList.remove('active');
        modal.querySelector('.kwlz-m-cancel').addEventListener('click', close);
        modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
        modal.querySelector('form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const listUuid = modal.querySelector('.kwlz-m-list').value;
            const body = {
                title: modal.querySelector('.kwlz-m-title').value.trim(),
                description: modal.querySelector('.kwlz-m-desc').value.trim() || null,
            };
            const linkBox = modal.querySelector('.kwlz-m-link');
            if (link && linkBox && linkBox.checked) body.link_url = link;
            if (!listUuid || !body.title) return;
            const btn = modal.querySelector('[type=submit]');
            btn.disabled = true;
            try {
                const r = await call('POST', `lists/${listUuid}/tasks`, body);
                close();
                const list = st.lists.find(l => l.uuid === listUuid);
                KodeWeb.toast('Item criado em ' + (list ? list.name : 'Lizta') + '.', 'success');
                if (!listFor(project)) await rememberList(project, listUuid);
                if (list) list.open_tasks_count = (list.open_tasks_count || 0) + 1;
                if (st.el && st.listUuid === listUuid) loadTasks();
                return r;
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            } finally {
                btn.disabled = false;
            }
        });
        modal.classList.add('active');
        const focus = title ? modal.querySelector('.kwlz-m-list').value ? modal.querySelector('[type=submit]') : modal.querySelector('.kwlz-m-list') : modal.querySelector('.kwlz-m-title');
        setTimeout(() => focus.focus(), 50);
    }

    function createFromEditor() {
        const t = KodeWeb.activeTab();
        const ed = KodeWeb.editor();
        if (!t || !ed) {
            createFrom({});
            return;
        }
        const range = ed.getSelectionRange();
        const row = range.start.row;
        const line = t.session.getLine(row);
        const code = ed.getSelectedText() || line;
        createFrom({ path: t.isLocal || t.isNew ? t.name : t.path, line: row + 1, text: line, code });
    }

    // Other plugins (TODO e FIXME) create items through this.
    KodeWeb.lizta = { createFrom, icon: ICON };

    KodeWeb.addTab(P, { title: 'Lizta', image: ICON, render: renderTab, onShow });
    KodeWeb.on('tab', () => activeProject());
    KodeWeb.addButton('header', { icon: '📋', image: ICON, label: 'Lizta', onClick: openTab });
    KodeWeb.addCommand({ id: 'lizta.open', title: 'Lizta: itens da lista do projeto', run: openTab });
    KodeWeb.addCommand({ id: 'lizta.create', title: 'Lizta: criar item desta linha ou da seleção', key: { win: 'Ctrl-Alt-L', mac: 'Command-Alt-L' }, run: createFromEditor });

    KodeWeb.addOptions(P, (container, values, save) => {
        container.innerHTML = '<div class="kwlz-opt-connect"></div><div class="kwlz-opt-form"></div>';
        const draw = () => connectForm(container.querySelector('.kwlz-opt-connect'), draw);
        authStatus(true).then(draw).catch(err => { container.querySelector('.kwlz-opt-connect').textContent = err.message; });
        KodeWeb.optionsForm([
            { key: 'link', label: 'Incluir o link de volta para o arquivo e a linha', type: 'checkbox' },
            { key: 'snippet', label: 'Incluir a linha ou o trecho selecionado na descrição', type: 'checkbox' }
        ], DEFAULTS)(container.querySelector('.kwlz-opt-form'), values, save);
    });
})();
