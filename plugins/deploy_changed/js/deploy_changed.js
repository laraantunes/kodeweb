// Enviar alterados: profiles (workspace folder → FTP/SFTP connection + remote folder),
// the list of what changed since the last upload or a commit, and the upload in batches.
(function () {
    if (!window.KodeWeb) return;
    const P = 'deploy_changed';
    const DEFAULT_IGNORE = ['.git', 'node_modules', '.env', '.env.*', '*.log', '.DS_Store', 'Thumbs.db', '.idea', '.vscode'].join('\n');
    const DEFAULTS = { profiles: [], default_ignore: DEFAULT_IGNORE, batch: 20 };
    const STATUS = { A: 'Novo', M: 'Alterado', D: 'Apagado', S: 'Já enviado' };

    const st = { el: null, profileId: null, changes: [], connections: [], busy: false, editing: null };

    function el(sel) { return st.el.querySelector(sel); }
    function settings() { return KodeWeb.settings(P, DEFAULTS); }
    function profiles() { return Array.isArray(settings().profiles) ? settings().profiles : []; }
    function profile() { return profiles().find(p => p.id === st.profileId) || null; }

    // Same rules as api.php: "/a/b" is a path from the profile folder, "a/b" too,
    // a bare name or pattern (".git", "*.log") matches any part of the path.
    function ignoreRules(text) {
        return String(text || '').split(/\r\n|\n|\r|,/).map(x => x.trim()).filter(Boolean);
    }
    function globRe(pat) {
        return new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    }
    function isIgnored(rel, rules) {
        const segs = rel.split('/');
        return rules.some(raw => {
            const anchored = raw.startsWith('/');
            const pat = raw.replace(/^\/+|\/+$/g, '');
            if (!pat) return false;
            if (!anchored && !pat.includes('/')) return segs.some(seg => globRe(pat).test(seg));
            return globRe(pat).test(rel) || (rel + '/').startsWith(pat + '/');
        });
    }

    function fmtSize(n) {
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace('.', ',') + ' KB';
        return (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
    }

    function fmtDate(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    async function loadConnections() {
        try {
            const res = await fetch(getApiUrl('ftp_connections_list') + '?action=ftp_connections_list');
            const data = await res.json();
            st.connections = data.success ? data.connections : [];
        } catch (e) {
            st.connections = [];
        }
    }

    function connName(id) {
        const c = st.connections.find(c => c.id === id);
        return c ? (c.name || c.host) : '(conexão apagada)';
    }

    function renderProfiles() {
        const select = el('.kwdep-profile');
        const list = profiles();
        select.innerHTML = '';
        if (!list.length) {
            select.innerHTML = '<option value="">Nenhum perfil</option>';
            st.profileId = null;
        } else {
            list.forEach(p => {
                const o = document.createElement('option');
                o.value = p.id;
                o.textContent = p.name;
                select.appendChild(o);
            });
            if (!list.some(p => p.id === st.profileId)) {
                let saved = null;
                try { saved = localStorage.getItem('kodeweb_deploy_profile'); } catch (e) {}
                st.profileId = list.some(p => p.id === saved) ? saved : list[0].id;
            }
            select.value = st.profileId;
        }
        const edit = el('.kwdep-edit');
        edit.disabled = !st.profileId;
        edit.title = st.profileId ? 'Editar perfil' : 'Crie um perfil com o ＋ para poder editar';
        renderSummary();
    }

    function renderSummary() {
        const p = profile();
        const box = el('.kwdep-summary');
        if (!p) {
            box.innerHTML = '';
            el('.kwdep-list').innerHTML = `<div class="kw-ptab-empty">Crie um perfil: a pasta do workspace, a conexão FTP/SFTP e a pasta no servidor.<br><button type="button" class="btn btn-primary btn-sm kwdep-new-inline" style="margin-top: 10px;">＋ Novo perfil</button></div>`;
            el('.kwdep-new-inline').addEventListener('click', () => editProfile(null));
            return;
        }
        box.innerHTML = `<span>📁 ${KodeWeb.escape(p.local_dir || '(raiz do workspace)')}</span><span>→</span><span>🌐 ${KodeWeb.escape(connName(p.connection_id))}:${KodeWeb.escape(p.remote_dir || '/')}</span>`;
    }

    function connectionOptionsHtml(selectedId) {
        if (!st.connections.length) return '<option value="">Nenhuma conexão salva: crie uma no botão 🌐 FTP</option>';
        return '<option value="">Escolha…</option>' + st.connections.map(c =>
            `<option value="${KodeWeb.escape(c.id)}" ${c.id === selectedId ? 'selected' : ''}>${KodeWeb.escape((c.name || c.host) + ' (' + (c.protocol || 'ftp').toUpperCase() + ')')}</option>`
        ).join('');
    }

    function syncConnectionSelect() {
        const sel = st.el && el('.kwdep-form select[name="connection_id"]');
        if (!sel) return;
        const current = sel.value;
        sel.innerHTML = connectionOptionsHtml(current);
        if (current && st.connections.some(c => c.id === current)) {
            sel.value = current;
        }
    }

    // --- profile editor ---

    async function editProfile(existing, presetDir) {
        st.editing = existing ? existing.id : '__new';
        await loadConnections();
        if (st.editing !== (existing ? existing.id : '__new')) return;
        const p = existing || { name: presetDir ? presetDir.split('/').pop() : '', local_dir: presetDir || '', connection_id: '', remote_dir: '/public_html', ignore: settings().default_ignore };
        el('.kwdep-list').innerHTML = `
            <form class="kwdep-form">
                <h4>${existing ? 'Editar perfil' : 'Novo perfil'}</h4>
                <div class="form-group"><label class="form-label">Nome</label><input class="form-input" name="name" required maxlength="60" value="${KodeWeb.escape(p.name)}" placeholder="kodeweb-site"></div>
                <div class="form-group"><label class="form-label">Pasta local (relativa ao workspace)</label><input class="form-input" name="local_dir" value="${KodeWeb.escape(p.local_dir)}" placeholder="kodeweb-site"></div>
                <div class="form-group"><label class="form-label">Conexão FTP/SFTP</label>
                    <select class="form-input" name="connection_id" required>${connectionOptionsHtml(p.connection_id)}</select></div>
                <div class="form-group"><label class="form-label">Pasta no servidor</label><input class="form-input" name="remote_dir" value="${KodeWeb.escape(p.remote_dir)}" placeholder="/public_html">
                    <button type="button" class="btn btn-sm kwdep-remote-pick" style="margin-top: 6px;">🌐 Escolher no servidor</button>
                    <div class="kwdep-picker kwdep-remote hidden"></div></div>
                <div class="form-group"><label class="form-label">Pastas e arquivos a ignorar</label><textarea class="form-input" name="ignore" rows="6">${KodeWeb.escape(p.ignore || '')}</textarea>
                    <div class="kw-plugin-option-help">Um por linha: um nome em qualquer lugar (.git), um padrão (*.log) ou um caminho a partir da pasta local (/storage/logs, /config.php).</div>
                    <button type="button" class="btn btn-sm kwdep-pick" style="margin-top: 6px;">📂 Escolher pastas e arquivos</button>
                    <div class="kwdep-picker kwdep-local hidden"></div></div>
                <div class="form-actions">
                    ${existing ? '<button type="button" class="btn btn-sm kwdep-delete" style="margin-right: auto; color: var(--accent-error);">Excluir perfil</button>' : ''}
                    <button type="button" class="btn btn-sm kwdep-cancel">Cancelar</button>
                    <button type="submit" class="btn btn-sm btn-primary">Salvar perfil</button>
                </div>
            </form>`;
        const form = el('.kwdep-form');
        form.querySelector('.kwdep-pick').addEventListener('click', () => togglePicker(form));
        form.querySelector('.kwdep-remote-pick').addEventListener('click', () => toggleRemotePicker(form));
        form.elements.connection_id.addEventListener('change', () => form.querySelector('.kwdep-remote').classList.add('hidden'));
        form.elements.remote_dir.addEventListener('input', () => syncRemotePicker(form));
        form.querySelector('.kwdep-cancel').addEventListener('click', () => { st.editing = null; renderSummary(); renderChanges(); });
        const del = form.querySelector('.kwdep-delete');
        if (del) del.addEventListener('click', async () => {
            if (!(await KodeWeb.confirm(`Excluir o perfil "${existing.name}"? O registro do último envio também é apagado; nada muda no servidor.`))) return;
            try {
                await KodeWeb.api(P, 'forget', { profile: existing.id, local_dir: existing.local_dir }).catch(() => {});
                const s = settings();
                s.profiles = profiles().filter(x => x.id !== existing.id);
                await KodeWeb.saveSettings(P, s);
                st.editing = null;
                st.changes = [];
                renderProfiles();
                renderChanges();
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            }
        });
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(form);
            const data = {
                id: existing ? existing.id : 'p' + Date.now().toString(36),
                name: String(fd.get('name')).trim(),
                local_dir: String(fd.get('local_dir')).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
                connection_id: String(fd.get('connection_id')),
                remote_dir: cleanRemote(fd.get('remote_dir')),
                ignore: String(fd.get('ignore'))
            };
            if (!data.connection_id) {
                KodeWeb.toast('Escolha a conexão FTP/SFTP.', 'error');
                return;
            }
            try {
                const s = settings();
                const list = profiles().slice();
                const i = list.findIndex(x => x.id === data.id);
                if (i >= 0) list[i] = data; else list.push(data);
                s.profiles = list;
                await KodeWeb.saveSettings(P, s);
                st.profileId = data.id;
                st.editing = null;
                st.changes = [];
                renderProfiles();
                check();
            } catch (err) {
                KodeWeb.toast('Erro ao salvar o perfil: ' + err.message, 'error');
            }
        });
    }

    // --- picking the destination folder on the server ---

    function cleanRemote(path) {
        return '/' + String(path).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    }

    function toggleRemotePicker(form) {
        const box = form.querySelector('.kwdep-remote');
        if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
        const connectionId = form.elements.connection_id.value;
        if (!connectionId) {
            KodeWeb.toast('Escolha a conexão FTP/SFTP primeiro.', 'error');
            form.elements.connection_id.focus();
            return;
        }
        box.classList.remove('hidden');
        box.innerHTML = '<div class="kwdep-picker-head">Abra as pastas e clique em "Usar" para copiar o caminho.</div><div class="kwdep-picker-tree"></div>';
        addRemoteFolder(form, box.querySelector('.kwdep-picker-tree'), connectionId, '/', '/', cleanRemote(form.elements.remote_dir.value));
    }

    function syncRemotePicker(form) {
        const current = cleanRemote(form.elements.remote_dir.value);
        form.querySelectorAll('.kwdep-remote .kwdep-picker-item').forEach(row => {
            const on = row.dataset.path === current;
            row.classList.toggle('kwdep-picker-current', on);
            row.querySelector('.kwdep-picker-add').textContent = on ? '✔ Em uso' : 'Usar';
        });
    }

    // One folder row; the root and the folders leading to `target` start open.
    function addRemoteFolder(form, parent, connectionId, path, name, target) {
        const row = document.createElement('div');
        row.className = 'kwdep-picker-item';
        row.dataset.path = path;
        row.title = path;
        row.innerHTML = `<span class="kwdep-picker-toggle">▸</span><span class="kwdep-picker-name">📁 ${KodeWeb.escape(name)}</span><button type="button" class="btn btn-sm kwdep-picker-add">Usar</button>`;
        const sub = document.createElement('div');
        sub.className = 'kwdep-picker-sub hidden';
        parent.append(row, sub);
        let loaded = false;
        const toggle = () => {
            const open = sub.classList.toggle('hidden') === false;
            row.querySelector('.kwdep-picker-toggle').textContent = open ? '▾' : '▸';
            if (!open || loaded) return;
            loaded = true;
            loadRemoteLevel(form, sub, connectionId, path, target).then(ok => { loaded = ok; });
        };
        row.querySelector('.kwdep-picker-toggle').addEventListener('click', toggle);
        row.querySelector('.kwdep-picker-name').addEventListener('click', toggle);
        row.querySelector('.kwdep-picker-add').addEventListener('click', () => {
            form.elements.remote_dir.value = path;
            syncRemotePicker(form);
        });
        if (path === '/' || target.startsWith(path + '/')) toggle();
    }

    async function loadRemoteLevel(form, sub, connectionId, path, target) {
        sub.innerHTML = '<div class="kwdep-picker-empty">Carregando…</div>';
        try {
            const fd = new FormData();
            fd.append('action', 'ftp_list');
            fd.append('connection_id', connectionId);
            fd.append('path', path);
            const res = await fetch(getApiUrl('ftp_list'), { method: 'POST', body: fd });
            const data = await res.json();
            if (!data.success) throw new Error(data.message || data.error || 'Não foi possível listar a pasta.');
            const dirs = data.items.filter(f => f.is_dir);
            sub.innerHTML = dirs.length ? '' : '<div class="kwdep-picker-empty">Nenhuma subpasta</div>';
            dirs.forEach(f => addRemoteFolder(form, sub, connectionId, f.path, f.name, target));
            syncRemotePicker(form);
            return true;
        } catch (err) {
            sub.innerHTML = `<div class="kwdep-picker-empty" style="color: var(--accent-error)">${KodeWeb.escape(err.message)}</div>`;
            return false;
        }
    }

    // --- picking folders/files to ignore ---

    function addIgnoreLine(textarea, line) {
        const rules = ignoreRules(textarea.value);
        if (rules.includes(line)) return false;
        textarea.value = textarea.value.replace(/\s+$/, '') + (textarea.value.trim() ? '\n' : '') + line;
        return true;
    }

    function togglePicker(form) {
        const box = form.querySelector('.kwdep-local');
        if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
        const base = String(form.elements.local_dir.value).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
        box.classList.remove('hidden');
        box.innerHTML = '<div class="kwdep-picker-head">Clique em ＋ para ignorar. Pasta: <b>' + KodeWeb.escape(base || '(raiz do workspace)') + '</b></div><div class="kwdep-picker-tree"></div>';
        loadPickerLevel(form, box.querySelector('.kwdep-picker-tree'), base, base);
    }

    async function loadPickerLevel(form, ul, dir, base) {
        ul.innerHTML = '<div class="kwdep-picker-empty">Carregando…</div>';
        try {
            const res = await fetch(getApiUrl('files_list') + '?action=files_list&path=' + encodeURIComponent(dir));
            const data = await res.json();
            if (!data.success) throw new Error(data.error || 'Não foi possível listar a pasta.');
            if (!data.files.length) { ul.innerHTML = '<div class="kwdep-picker-empty">Pasta vazia</div>'; return; }
            ul.innerHTML = '';
            const rules = () => ignoreRules(form.elements.ignore.value);
            data.files.forEach(f => {
                const full = String(f.path).replace(/\\/g, '/').replace(/^\/+/, '');
                const rel = base && full.startsWith(base + '/') ? full.slice(base.length + 1) : full;
                const row = document.createElement('div');
                row.className = 'kwdep-picker-item';
                row.innerHTML = `<span class="kwdep-picker-toggle">${f.is_dir ? '▸' : ''}</span><span class="kwdep-picker-name">${f.is_dir ? '📁' : '📄'} ${KodeWeb.escape(f.name)}</span><button type="button" class="btn btn-sm kwdep-picker-add"></button>`;
                const add = row.querySelector('.kwdep-picker-add');
                const sync = () => {
                    const on = isIgnored(rel, rules());
                    add.textContent = on ? 'ignorado' : '＋';
                    add.disabled = on;
                    row.classList.toggle('kwdep-picker-off', on);
                };
                sync();
                add.addEventListener('click', () => {
                    addIgnoreLine(form.elements.ignore, '/' + rel);
                    form.querySelectorAll('.kwdep-local .kwdep-picker-item').forEach(r => r._sync && r._sync());
                });
                row._sync = sync;
                ul.appendChild(row);
                if (f.is_dir) {
                    const sub = document.createElement('div');
                    sub.className = 'kwdep-picker-sub hidden';
                    ul.appendChild(sub);
                    row.querySelector('.kwdep-picker-name').addEventListener('click', () => {
                        const open = sub.classList.toggle('hidden') === false;
                        row.querySelector('.kwdep-picker-toggle').textContent = open ? '▾' : '▸';
                        if (open && !sub.dataset.loaded) { sub.dataset.loaded = '1'; loadPickerLevel(form, sub, full, base); }
                    });
                }
            });
        } catch (err) {
            ul.innerHTML = `<div class="kwdep-picker-empty" style="color: var(--accent-error)">${KodeWeb.escape(err.message)}</div>`;
        }
    }

    // "Ignorar" and row context menu.
    function closeMenus() {
        document.querySelectorAll('.kwdep-menu').forEach(m => m.remove());
    }

    function bindMenuDismiss(menu) {
        const off = (e) => {
            if (e.type === 'keydown' && e.key !== 'Escape') return;
            if (e.type === 'mousedown' && menu.contains(e.target)) return;
            closeMenus();
            document.removeEventListener('mousedown', off);
            document.removeEventListener('keydown', off);
        };
        setTimeout(() => {
            document.addEventListener('mousedown', off);
            document.addEventListener('keydown', off);
        }, 0);
    }

    function openIgnoreMenu(btn, rel) {
        closeMenus();
        const parts = rel.split('/');
        const opts = [{ line: '/' + rel, label: 'Este arquivo' }];
        for (let i = parts.length - 1; i >= 1; i--) {
            const dir = parts.slice(0, i).join('/');
            opts.push({ line: '/' + dir, label: 'A pasta /' + dir });
        }
        const ext = /\.([A-Za-z0-9_-]{1,12})$/.exec(parts[parts.length - 1]);
        if (ext) opts.push({ line: '*.' + ext[1], label: 'Todos os *.' + ext[1] });
        const menu = document.createElement('div');
        menu.className = 'kwdep-menu';
        menu.innerHTML = '<div class="kwdep-menu-title">Ignorar neste perfil</div>' + opts.map((o, i) => `<button type="button" data-i="${i}">${KodeWeb.escape(o.label)}</button>`).join('');
        document.body.appendChild(menu);
        const r = btn.getBoundingClientRect();
        const w = menu.offsetWidth, h = menu.offsetHeight;
        menu.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
        menu.style.top = (r.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4) + 'px';
        menu.addEventListener('click', (e) => {
            const b = e.target.closest('button[data-i]');
            if (!b) return;
            closeMenus();
            addIgnore(opts[+b.dataset.i].line);
        });
        bindMenuDismiss(menu);
    }

    function openRowContextMenu(e, idx, row) {
        const c = st.changes[idx];
        const p = profile();
        if (!c || !p) return;
        closeMenus();
        const items = [];
        if (c.status !== 'D') {
            items.push({ action: 'open', label: '👁️ Abrir em outra aba' });
        }
        items.push({ action: 'toggle', label: c.checked ? '☐ Desselecionar' : '☑️ Selecionar' });

        const menu = document.createElement('div');
        menu.className = 'kwdep-menu';
        menu.innerHTML = items.map(it => `<button type="button" data-action="${it.action}">${KodeWeb.escape(it.label)}</button>`).join('');
        document.body.appendChild(menu);
        const w = menu.offsetWidth, h = menu.offsetHeight;
        menu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - w - 8)) + 'px';
        menu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - h - 8)) + 'px';
        menu.addEventListener('click', (ev) => {
            const b = ev.target.closest('button[data-action]');
            if (!b) return;
            closeMenus();
            if (b.dataset.action === 'open') {
                const fullPath = p.local_dir ? `${p.local_dir}/${c.path}` : c.path;
                KodeWeb.openAt(fullPath);
            } else if (b.dataset.action === 'toggle') {
                c.checked = !c.checked;
                const cb = row.querySelector('input[type=checkbox]');
                if (cb) cb.checked = c.checked;
                updateActions();
            }
        });
        bindMenuDismiss(menu);
    }

    async function addIgnore(line) {
        const p = profile();
        if (!p) return;
        const rules = ignoreRules(p.ignore);
        if (!rules.includes(line)) {
            try {
                const s = settings();
                s.profiles = profiles().map(x => x.id === p.id ? Object.assign({}, x, { ignore: (String(x.ignore || '').replace(/\s+$/, '') + (String(x.ignore || '').trim() ? '\n' : '') + line) }) : x);
                await KodeWeb.saveSettings(P, s);
            } catch (err) {
                KodeWeb.toast('Erro ao salvar o perfil: ' + err.message, 'error');
                return;
            }
        }
        const now = ignoreRules(profile().ignore);
        const before = st.changes.length;
        st.changes = st.changes.filter(c => !isIgnored(c.path, now));
        if (typeof st.total === 'number') st.total -= before - st.changes.length;
        renderChanges();
        KodeWeb.toast(`"${line}" ignorado neste perfil. Para desfazer, edite o perfil no ✏️.`, 'success');
    }

    // --- changes ---

    function payload(p) {
        return { profile: p.id, local_dir: p.local_dir, ignore: p.ignore || '' };
    }

    // resend: every file of the folder, whatever the record of the last upload says.
    async function check(resend) {
        const p = profile();
        if (!p || st.busy) return;
        const mode = resend === true ? 'all' : el('.kwdep-mode').value;
        const commit = el('.kwdep-commit').value.trim();
        if (mode === 'commit' && !commit) {
            KodeWeb.toast('Digite o commit, a tag ou a branch para comparar.', 'error');
            el('.kwdep-commit').focus();
            return;
        }
        st.editing = null;
        el('.kwdep-list').innerHTML = '<div class="kw-ptab-empty">Comparando…</div>';
        try {
            const res = await KodeWeb.api(P, 'scan', Object.assign(payload(p), { mode, commit }));
            if (st.profileId !== p.id || st.editing) return;
            st.changes = res.changes.map(c => Object.assign(c, { checked: mode !== 'all' && c.status !== 'D' }));
            st.first = res.first;
            st.total = res.total;
            st.lastSent = res.last_sent;
            st.mode = mode;
            renderChanges();
        } catch (err) {
            if (st.profileId !== p.id || st.editing) return;
            el('.kwdep-list').innerHTML = `<div class="kw-ptab-empty" style="color: var(--accent-error)">${KodeWeb.escape(err.message)}</div>`;
        }
    }

    function renderChanges() {
        const box = el('.kwdep-list');
        const p = profile();
        if (!p || st.editing) return;
        const info = el('.kwdep-info');
        if (st.mode === 'all') {
            info.textContent = `Reenvio: todos os ${st.total} arquivos da pasta, inclusive os já enviados. Marque os que quer enviar de novo.`;
        } else if (st.mode !== 'commit' && st.first) {
            info.innerHTML = `Ainda não há envio registrado para este perfil, então os ${st.total} arquivos da pasta aparecem como novos. Se o servidor já está igual ao workspace, use <button type="button" class="btn btn-sm kwdep-mark-inline">✔ Marcar tudo como enviado</button> e da próxima vez só o que mudar aparece.`;
            info.querySelector('.kwdep-mark-inline').addEventListener('click', markAll);
        } else if (st.mode !== 'commit' && st.lastSent) {
            info.textContent = `Último envio registrado: ${fmtDate(st.lastSent)}.`;
        } else {
            info.textContent = st.mode === 'commit' ? 'Arquivos que mudaram desde o commit, mais os que o git ainda não acompanha.' : '';
        }
        if (!st.changes.length) {
            box.innerHTML = st.total === undefined
                ? '<div class="kw-ptab-empty">Clique em 🔍 Verificar para ver o que mudou.</div>'
                : st.mode === 'all'
                    ? '<div class="kw-ptab-empty">Nenhum arquivo nesta pasta (fora os ignorados).</div>'
                    : '<div class="kw-ptab-empty">Nada para enviar: o servidor está em dia com esta pasta. Para enviar de novo, use 🔁 Reenviar.</div>';
            updateActions();
            return;
        }
        const rows = st.changes.map((c, i) => `
            <label class="kwdep-row kwdep-${c.status}" data-i="${i}">
                <input type="checkbox" data-i="${i}" ${c.checked ? 'checked' : ''}>
                <span class="kwdep-status">${STATUS[c.status]}</span>
                <span class="kwdep-path">${KodeWeb.escape(c.path)}</span>
                <span class="kwdep-size">${c.status === 'D' ? 'apagar no servidor' : fmtSize(c.size)}</span>
                <button type="button" class="kwdep-ignore" data-i="${i}" title="Ignorar este arquivo, a pasta dele ou a extensão">🚫</button>
            </label>`).join('');
        box.innerHTML = `<div class="kwdep-rows">${rows}</div>`;
        box.querySelectorAll('.kwdep-row').forEach(row => row.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openRowContextMenu(e, +row.dataset.i, row);
        }));
        box.querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', () => {
            st.changes[+cb.dataset.i].checked = cb.checked;
            updateActions();
        }));
        box.querySelectorAll('.kwdep-ignore').forEach(b => b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openIgnoreMenu(b, st.changes[+b.dataset.i].path);
        }));
        updateActions();
    }

    function updateActions() {
        const chosen = st.changes.filter(c => c.checked);
        const send = chosen.filter(c => c.status !== 'D').length;
        const del = chosen.filter(c => c.status === 'D').length;
        const btn = el('.kwdep-send');
        btn.disabled = !chosen.length || st.busy;
        btn.textContent = chosen.length ? `🚀 Enviar ${send} arquivo${send === 1 ? '' : 's'}` + (del ? ` e apagar ${del}` : '') : '🚀 Enviar';
        el('.kwdep-all').checked = st.changes.length > 0 && chosen.length === st.changes.length;
        el('.kwdep-all').disabled = !st.changes.length;
    }

    async function send() {
        const p = profile();
        const chosen = st.changes.filter(c => c.checked);
        if (!p || !chosen.length || st.busy) return;
        const toSend = chosen.filter(c => c.status !== 'D').map(c => c.path);
        const toDelete = chosen.filter(c => c.status === 'D').map(c => c.path);
        const where = `${connName(p.connection_id)}:${p.remote_dir}`;
        const msg = `Enviar ${toSend.length} arquivo${toSend.length === 1 ? '' : 's'}` + (toDelete.length ? ` e apagar ${toDelete.length}` : '') + ` em ${where}?`;
        if (!(await KodeWeb.confirm(msg))) return;

        st.busy = true;
        updateActions();
        const size = Math.max(1, Math.min(100, Number(settings().batch) || 20));
        const jobs = [];
        for (let i = 0; i < toSend.length; i += size) jobs.push({ send: toSend.slice(i, i + size), delete: [] });
        for (let i = 0; i < toDelete.length; i += size) jobs.push({ send: [], delete: toDelete.slice(i, i + size) });
        const total = toSend.length + toDelete.length;
        let done = 0;
        const failed = [];
        const progress = el('.kwdep-progress');
        progress.classList.remove('hidden');
        try {
            for (const job of jobs) {
                progress.querySelector('span').textContent = `Enviando… ${done} de ${total}`;
                progress.querySelector('i').style.width = (done / total * 100) + '%';
                const res = await KodeWeb.api(P, 'upload', Object.assign(payload(p), {
                    connection_id: p.connection_id, remote_dir: p.remote_dir, send: job.send, delete: job.delete
                }));
                res.results.forEach(r => {
                    done++;
                    if (!r.ok) failed.push(r);
                    const c = st.changes.find(x => x.path === r.path);
                    if (!c || !r.ok) return;
                    // The resend list keeps showing the whole folder.
                    if (st.mode === 'all') { c.status = 'S'; c.checked = false; }
                    else c.sent = true;
                });
            }
            st.changes = st.changes.filter(c => !c.sent);
            if (failed.length) {
                KodeWeb.toast(`${done - failed.length} de ${total} feitos. Falharam: ${failed.slice(0, 5).map(f => f.path).join(', ')}${failed.length > 5 ? '…' : ''}`, 'error');
            } else {
                KodeWeb.toast(`${total} arquivo${total === 1 ? '' : 's'} em dia em ${where}.`, 'success');
            }
        } catch (err) {
            KodeWeb.toast('Envio interrompido: ' + err.message, 'error');
            st.changes = st.changes.filter(c => !c.sent);
        } finally {
            st.busy = false;
            progress.classList.add('hidden');
            st.first = false;
            st.lastSent = new Date().toISOString();
            renderChanges();
        }
    }

    async function markAll() {
        const p = profile();
        if (!p) return;
        if (!(await KodeWeb.confirm(`Registrar que o servidor já tem tudo de "${p.local_dir || 'raiz do workspace'}" como está agora? Nada é enviado; da próxima vez só aparece o que mudar a partir daqui.`))) return;
        try {
            await KodeWeb.api(P, 'mark', payload(p));
            KodeWeb.toast('Estado atual registrado como enviado.', 'success');
            el('.kwdep-mode').value = 'last';
            check();
        } catch (err) {
            KodeWeb.toast(err.message, 'error');
        }
    }

    function render(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">🚀 Enviar alterados</span>
                    <select class="form-input kwdep-profile" title="Perfil"></select>
                    <button type="button" class="btn btn-sm kwdep-edit" title="Crie um perfil com o ＋ para poder editar" disabled>✏️</button>
                    <button type="button" class="btn btn-sm kwdep-new" title="Novo perfil">＋</button>
                    <select class="form-input kwdep-mode" title="Comparar com">
                        <option value="last">desde o último envio</option>
                        <option value="commit">desde um commit</option>
                    </select>
                    <input type="text" class="form-input kwdep-commit hidden" placeholder="commit, tag ou branch" spellcheck="false">
                    <button type="button" class="btn btn-sm btn-primary kwdep-check">🔍 Verificar</button>
                    <button type="button" class="btn btn-sm kwdep-resend" title="Lista todos os arquivos da pasta do perfil, inclusive os já enviados, para enviar de novo">🔁 Reenviar</button>
                    <span class="kw-ptab-status kwdep-summary"></span>
                </div>
                <div class="kwdep-actions">
                    <label class="kw-check"><input type="checkbox" class="kwdep-all"> <span>Todos</span></label>
                    <span class="kw-ptab-status kwdep-info"></span>
                    <span class="kwdep-progress hidden"><b><i></i></b><span></span></span>
                    <button type="button" class="btn btn-sm kwdep-mark" title="Registra o estado atual como enviado, sem enviar nada">✔ Marcar tudo como enviado</button>
                    <button type="button" class="btn btn-sm btn-primary kwdep-send" disabled>🚀 Enviar</button>
                </div>
                <div class="kw-ptab-body kwdep-list"></div>
            </div>`;
        st.el = container;
        el('.kwdep-profile').addEventListener('change', (e) => {
            st.profileId = e.target.value;
            try { localStorage.setItem('kodeweb_deploy_profile', st.profileId); } catch (er) {}
            st.changes = [];
            st.total = undefined;
            st.editing = null;
            renderSummary();
            renderChanges();
        });
        el('.kwdep-edit').addEventListener('click', () => profile() && editProfile(profile()));
        el('.kwdep-new').addEventListener('click', () => editProfile(null));
        el('.kwdep-mode').addEventListener('change', (e) => {
            el('.kwdep-commit').classList.toggle('hidden', e.target.value !== 'commit');
            if (e.target.value === 'commit') el('.kwdep-commit').focus();
        });
        el('.kwdep-commit').addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
        el('.kwdep-check').addEventListener('click', () => check());
        el('.kwdep-resend').addEventListener('click', () => check(true));
        el('.kwdep-send').addEventListener('click', send);
        el('.kwdep-mark').addEventListener('click', markAll);
        el('.kwdep-all').addEventListener('change', (e) => {
            st.changes.forEach(c => { c.checked = e.target.checked; });
            renderChanges();
        });
        loadConnections().then(() => {
            renderProfiles();
            renderChanges();
            if (st.pendingDir !== undefined) openForDir(st.pendingDir);
        });
    }

    // Folder from the tree: its profile, or a new one for it.
    function openForDir(dir) {
        const p = profiles().find(x => (x.local_dir || '') === dir);
        if (p) {
            st.profileId = p.id;
            renderProfiles();
            check();
        } else {
            editProfile(null, dir);
        }
        st.pendingDir = undefined;
    }

    function refreshConnectionsUI() {
        if (!st.el) return;
        loadConnections().then(() => {
            if (st.editing) syncConnectionSelect();
            else renderSummary();
        });
    }

    KodeWeb.addTab(P, { title: '🚀 Enviar alterados', render, onShow: refreshConnectionsUI });
    KodeWeb.on('ftp:connectionsChanged', refreshConnectionsUI);
    const open = () => KodeWeb.openTab(P);
    KodeWeb.addButton('header', { icon: '🚀', label: 'Enviar alterados', onClick: open });
    KodeWeb.addCommand({ id: 'deploy_changed.open', title: 'Enviar alterados: abrir', run: open });
    KodeWeb.addFileMenu({
        id: 'deploy_changed.dir',
        icon: '🚀',
        label: 'Enviar alterados desta pasta',
        when: (path, isDir) => isDir,
        run: (path) => {
            const dir = String(path).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
            if (st.el) {
                open();
                loadConnections().then(() => openForDir(dir));
            } else {
                st.pendingDir = dir;
                open();
            }
        }
    });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'default_ignore', label: 'O que ignorar nos perfis novos', type: 'textarea', rows: 6, help: 'Cada perfil tem a sua lista, editável no ✏️ da aba (com 📂 para escolher pastas e arquivos) ou no 🚫 de cada linha. Um por linha: um nome em qualquer lugar (.git), um padrão (*.log) ou um caminho a partir da pasta local (/storage/logs).' },
        { key: 'batch', label: 'Arquivos por requisição', type: 'number', min: 1, max: 100, help: 'Os perfis ficam na própria aba (🚀 no menu 🧩 Plugins ou com o botão direito numa pasta).' }
    ], DEFAULTS));
})();
