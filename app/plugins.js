// Plugin API: the stable surface plugins use (window.KodeWeb), instead of reaching into
// the IDE's HTML. Plugin scripts load right after this file, before DOMContentLoaded.
(function () {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
    const tabs = {};          // 'plugin_<id>' -> { id, title, render, onShow, onHide, container, rendered }
    const commands = [];      // { id, title, key, run, plugin }
    const fileMenu = [];      // { id, label, when, run }
    const headerItems = [];   // { id, icon, label, title, onClick }
    const optionPages = {};   // folder -> render(container, settings, save)
    const handlers = {};      // event -> [{ fn, order }]
    const settingsStore = window.KW_PLUGIN_SETTINGS || {};
    let editorReady = false;
    let shownPluginTab = null;

    // --- keys -------------------------------------------------------------

    function keyFor(key) {
        if (!key) return '';
        if (typeof key === 'string') return key;
        return (isMac ? key.mac : key.win) || key.win || '';
    }

    function keyLabel(key) {
        const k = keyFor(key);
        if (!k) return '';
        return k.split('|')[0].split('-').map(p => ({ Command: '⌘', Option: '⌥', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' }[p] || p)).join('+');
    }

    function keyMatches(key, e) {
        return keyFor(key).split('|').some(combo => {
            const parts = combo.split('-');
            const last = parts.pop().toLowerCase();
            const want = { ctrl: false, shift: false, alt: false };
            parts.forEach(p => {
                if (p === 'Ctrl' || p === 'Command') want.ctrl = true;
                if (p === 'Shift') want.shift = true;
                if (p === 'Alt' || p === 'Option') want.alt = true;
            });
            if (want.ctrl !== (e.ctrlKey || e.metaKey) || want.shift !== e.shiftKey || want.alt !== e.altKey) return false;
            const code = (e.code || '').toLowerCase();
            return code === 'key' + last || code === 'digit' + last || (e.key || '').toLowerCase() === last;
        });
    }

    function bindAce(cmd) {
        if (!state.editor || !cmd.key) return;
        state.editor.commands.addCommand({
            name: 'kw-' + cmd.id,
            bindKey: typeof cmd.key === 'string' ? { win: cmd.key, mac: cmd.key } : cmd.key,
            exec: () => { cmd.run(); return true; }
        });
    }

    // --- helpers for the plugin menu in the top bar --------------------------

    function ensureHeaderButton() {
        if (document.getElementById('kw-plugins-btn')) return;
        const help = document.getElementById('help-btn');
        if (!help) return;
        const btn = document.createElement('button');
        btn.className = 'toggle-btn tooltip-right';
        btn.id = 'kw-plugins-btn';
        btn.type = 'button';
        btn.title = 'Plugins';
        btn.innerHTML = '<span>🧩</span> Plugins';
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            togglePluginMenu(btn);
        });
        help.parentNode.insertBefore(btn, help);
    }

    function togglePluginMenu(btn) {
        let menu = document.getElementById('kw-plugin-menu');
        if (menu && menu.classList.contains('active')) {
            menu.classList.remove('active');
            return;
        }
        if (!menu) {
            menu = document.createElement('div');
            menu.id = 'kw-plugin-menu';
            menu.className = 'kw-plugin-menu';
            document.body.appendChild(menu);
            document.addEventListener('click', (e) => {
                if (!menu.contains(e.target) && e.target.closest('#kw-plugins-btn') === null) menu.classList.remove('active');
            });
        }
        menu.innerHTML = '';
        headerItems.forEach(item => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'kw-plugin-menu-item';
            const icon = item.image ? `<img src="${escapeHTML(item.image)}" alt="">` : escapeHTML(item.icon || '🧩');
            row.innerHTML = `<span class="kw-plugin-menu-icon">${icon}</span><span>${escapeHTML(item.label)}</span>`;
            if (item.title) row.title = item.title;
            row.addEventListener('click', () => {
                menu.classList.remove('active');
                item.onClick();
            });
            menu.appendChild(row);
        });
        // Phone: the 🧩 button lives in the ⋯ sheet. That sheet closes and the plugin list
        // opens in its place, under the header (CSS sets the position).
        const sheet = window.matchMedia('(max-width: 768px), (max-width: 1100px) and (max-height: 560px)').matches;
        if (sheet) {
            document.body.classList.remove('mobile-menu-open');
            menu.style.top = '';
            menu.style.left = '';
        } else {
            const rect = btn.getBoundingClientRect();
            menu.style.top = (rect.bottom + 6) + 'px';
            menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 240)) + 'px';
        }
        menu.classList.toggle('kw-plugin-menu-sheet', sheet);
        menu.classList.add('active');
    }

    // --- options form builder ------------------------------------------------

    // fields: [{ key, label, type: checkbox|text|number|select|textarea, options: [[value, label]], help, placeholder }]
    function optionsForm(fields, defaults) {
        return (container, settings, save) => {
            const values = Object.assign({}, defaults || {}, settings);
            container.innerHTML = '';
            const form = document.createElement('form');
            form.className = 'kw-plugin-options-form';
            fields.forEach(f => {
                const row = document.createElement('div');
                row.className = 'form-group kw-plugin-option';
                const id = 'kwopt-' + Math.random().toString(36).slice(2);
                let input;
                if (f.type === 'checkbox') {
                    row.classList.add('kw-plugin-option-check');
                    row.innerHTML = `<label class="kw-check"><input type="checkbox" id="${id}"> <span>${escapeHTML(f.label)}</span></label>`;
                    input = row.querySelector('input');
                    input.checked = !!values[f.key];
                } else {
                    row.innerHTML = `<label class="form-label" for="${id}">${escapeHTML(f.label)}</label>`;
                    if (f.type === 'select') {
                        input = document.createElement('select');
                        (f.options || []).forEach(([v, l]) => {
                            const o = document.createElement('option');
                            o.value = v;
                            o.textContent = l;
                            input.appendChild(o);
                        });
                    } else if (f.type === 'textarea') {
                        input = document.createElement('textarea');
                        input.rows = f.rows || 4;
                    } else {
                        input = document.createElement('input');
                        input.type = f.type === 'number' ? 'number' : 'text';
                        if (f.min !== undefined) input.min = f.min;
                        if (f.max !== undefined) input.max = f.max;
                    }
                    input.id = id;
                    input.className = 'form-input';
                    if (f.placeholder) input.placeholder = f.placeholder;
                    input.value = values[f.key] !== undefined && values[f.key] !== null ? values[f.key] : '';
                    row.appendChild(input);
                }
                if (f.help) {
                    const help = document.createElement('div');
                    help.className = 'kw-plugin-option-help';
                    help.textContent = f.help;
                    row.appendChild(help);
                }
                input.dataset.key = f.key;
                input.dataset.type = f.type || 'text';
                form.appendChild(row);
            });
            const actions = document.createElement('div');
            actions.className = 'form-actions';
            actions.innerHTML = '<button type="submit" class="btn btn-primary btn-sm">Salvar configurações</button>';
            form.appendChild(actions);
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const out = Object.assign({}, settings);
                form.querySelectorAll('[data-key]').forEach(el => {
                    const t = el.dataset.type;
                    if (t === 'checkbox') out[el.dataset.key] = el.checked;
                    else if (t === 'number') out[el.dataset.key] = el.value === '' ? null : Number(el.value);
                    else out[el.dataset.key] = el.value;
                });
                save(out);
            });
            container.appendChild(form);
        };
    }

    // --- the API ------------------------------------------------------------

    const KodeWeb = {
        version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : '',
        plugins: window.KW_PLUGINS || [],
        isMac,
        escape: (s) => escapeHTML(s),
        toast: (message, type) => showToast(message, type),

        /** Resolves true when the user confirms in the IDE's modal, false when it is closed. */
        confirm(message) {
            return new Promise(resolve => {
                const modal = document.getElementById('modal-confirm');
                let done = false;
                const finish = (v) => {
                    if (done) return;
                    done = true;
                    observer.disconnect();
                    resolve(v);
                };
                const observer = new MutationObserver(() => {
                    // Closed without OK (Cancelar, Esc, click outside): the OK callback runs first otherwise.
                    if (!modal.classList.contains('active')) setTimeout(() => finish(false), 0);
                });
                showConfirm(message, () => finish(true));
                observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
            });
        },

        /** Saved settings of a plugin (Opções › Plugins › Configurar), merged over defaults. */
        settings(plugin, defaults) {
            return Object.assign({}, defaults || {}, settingsStore[plugin] || {});
        },

        async saveSettings(plugin, values) {
            const fd = new FormData();
            fd.append('action', 'save_plugin_settings');
            fd.append('plugin', plugin);
            fd.append('settings', JSON.stringify(values || {}));
            const res = await fetch(getApiUrl('save_plugin_settings'), { method: 'POST', body: fd });
            const data = await res.json().catch(() => ({ success: false, message: 'Resposta inválida do servidor.' }));
            if (!data.success) throw new Error(data.message || 'Erro ao salvar.');
            settingsStore[plugin] = values;
            KodeWeb.emit('settings:' + plugin, values);
            return values;
        },

        /**
         * Calls plugins/<plugin>/api.php with the given action. Objects and arrays are sent
         * as JSON. { background: true } keeps the top bar's "Processando..." hidden (polling).
         */
        async api(plugin, action, data, opts) {
            const fd = new FormData();
            fd.append('plugin', plugin);
            fd.append('action', action);
            Object.entries(data || {}).forEach(([k, v]) => {
                if (v === undefined || v === null) return;
                fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
            });
            const res = await fetch('api/plugin.php', { method: 'POST', body: fd, kwBackground: !!(opts && opts.background) });
            let json;
            try {
                json = await res.json();
            } catch (e) {
                throw new Error('Resposta inválida do servidor (HTTP ' + res.status + ').');
            }
            if (!json.success) throw new Error(json.message || 'Erro desconhecido.');
            return json;
        },

        /** A tab of its own in the editor area. render(container) runs on first open; opts.image shows an icon before the title. */
        addTab(id, opts) {
            const path = 'plugin_' + id;
            tabs[path] = Object.assign({ id, title: id, rendered: false, container: null }, opts || {});
            return { open: (title) => KodeWeb.openTab(id, title), path };
        },

        openTab(id, title) {
            const t = tabs['plugin_' + id];
            if (!t) return;
            ensureTab('plugin_' + id);
            return openFile('plugin_' + id, title || t.title);
        },

        tabContainer(id) {
            return ensureTab('plugin_' + id);
        },

        /** where: 'header' (🧩 Plugins menu in the top bar), 'terminal' (terminal panel bar) or 'about' (Opções › Sobre). */
        addButton(where, opts) {
            if (where === 'header') {
                headerItems.push(opts);
                ensureHeaderButton();
                return;
            }
            let host = null;
            if (where === 'terminal') host = document.querySelector('.terminal-panel .sidebar-header > div:nth-child(2)');
            if (where === 'about') host = document.querySelector('#options-about-view > div');
            if (!host || (opts.id && document.getElementById(opts.id))) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            if (opts.id) btn.id = opts.id;
            if (opts.title) btn.title = opts.title;
            // opts.html (trusted markup from the plugin itself) or icon + label as text.
            const fill = () => {
                if (opts.html) btn.innerHTML = opts.html;
                else btn.textContent = (opts.icon ? opts.icon + ' ' : '') + opts.label;
            };
            if (where === 'terminal') {
                btn.className = 'btn btn-sm tooltip-left kw-plugin-terminal-btn';
                fill();
                host.appendChild(btn);
            } else {
                btn.className = 'btn btn-primary';
                fill();
                const wrap = document.createElement('div');
                wrap.style.marginTop = '12px';
                wrap.appendChild(btn);
                host.appendChild(wrap);
            }
            btn.addEventListener('click', opts.onClick);
            return btn;
        },

        /** A command in the palette (Ctrl+Shift+P, or ">" in Ctrl+P), with an optional shortcut. */
        addCommand(cmd) {
            commands.push(cmd);
            if (editorReady) bindAce(cmd);
        },

        /** Item in the file tree's context menu. when(path, isDir, name) decides if it shows. */
        addFileMenu(item) {
            fileMenu.push(item);
        },

        /** Settings page under Opções › Plugins › Configurar. render(container, settings, save). */
        addOptions(plugin, render) {
            optionPages[plugin] = render;
        },

        optionsForm,

        /** URL of a file shipped with a plugin, such as an icon: KodeWeb.asset('lizta', 'img/lizta.svg'). */
        asset: (plugin, file) => 'plugins/' + encodeURIComponent(plugin) + '/' + String(file).split('/').map(encodeURIComponent).join('/'),

        /** Events: 'beforeSave' (ctx: text can be changed, cancel = true stops), 'saved', 'open', 'tab'. */
        on(event, fn, opts) {
            (handlers[event] = handlers[event] || []).push({ fn, order: (opts && opts.order) || 50 });
            handlers[event].sort((a, b) => a.order - b.order);
        },

        emit(event, ...args) {
            (handlers[event] || []).forEach(h => {
                try { h.fn(...args); } catch (e) { console.error('Plugin (' + event + '):', e); }
            });
        },

        /** Opens a workspace file (relative path) at a line. */
        async openAt(path, line, column) {
            const name = path.split(/[\\/]/).pop();
            if (line > 0 && typeof openSearchResult === 'function') return openSearchResult(path, name, line, column || 0);
            return openFile(path, name);
        },

        /** Opens a file given its absolute path on the server, if it is inside the workspace. */
        async openAbsolute(absPath, line) {
            const fd = new FormData();
            fd.append('action', 'file_locate');
            fd.append('abs_path', absPath);
            const res = await fetch(getApiUrl('file_locate'), { method: 'POST', body: fd });
            const data = await res.json();
            if (!data.success) throw new Error(data.message || 'Arquivo fora do workspace.');
            return KodeWeb.openAt(data.path, line);
        },

        /** The text tab in front: { path, name, ext, session, isRemote, isLocal }, or null. */
        activeTab() {
            const t = state.activeTabPath ? state.openTabs[state.activeTabPath] : null;
            if (!t || !t.session) return null;
            return {
                path: t.path, name: t.name, ext: (t.name.split('.').pop() || '').toLowerCase(),
                session: t.session, isRemote: t.path.startsWith('ftp://'), isLocal: !!t.isLocal, isNew: !!t.isNew, raw: t
            };
        },

        editor() {
            return state.editor;
        },

        /** Replaces a session's whole text keeping the cursor and scroll (one undo step). */
        replaceText(session, text) {
            if (session.getValue() === text) return;
            const ed = state.editor && state.editor.getSession() === session ? state.editor : null;
            const cursor = ed ? ed.getCursorPosition() : null;
            const top = session.getScrollTop();
            session.getDocument().setValue(text);
            if (cursor) ed.moveCursorToPosition(cursor);
            session.setScrollTop(top);
        },

        // --- used by the IDE core (tabs.js, files.js, modals.js, terminal.js) ---

        _hasTab: (path) => !!tabs[path],
        _tabImage: (path) => (tabs[path] && tabs[path].image) || '',
        _ensureTab: (path) => ensureTab(path),
        _afterActivate(path) {
            if (shownPluginTab && shownPluginTab !== path && tabs[shownPluginTab] && tabs[shownPluginTab].onHide) {
                try { tabs[shownPluginTab].onHide(); } catch (e) { console.error(e); }
            }
            document.querySelectorAll('.plugin-container').forEach(el => {
                el.classList.toggle('hidden', el.id !== path + '-container');
            });
            const t = tabs[path];
            if (t && shownPluginTab !== path && t.onShow) {
                try { t.onShow(t.container); } catch (e) { console.error(e); }
            }
            shownPluginTab = t ? path : null;
            KodeWeb.emit('tab', path);
        },
        _closed(path) {
            const t = tabs[path];
            if (t && t.onClose) {
                try { t.onClose(); } catch (e) { console.error(e); }
            }
            if (shownPluginTab === path) shownPluginTab = null;
        },
        async _beforeSave(tab) {
            const list = handlers.beforeSave || [];
            if (!list.length) return true;
            const original = tab.session.getValue();
            const ctx = {
                tab, path: tab.path, name: tab.name, ext: (tab.name.split('.').pop() || '').toLowerCase(),
                isRemote: tab.path.startsWith('ftp://'), isLocal: !!tab.isLocal,
                text: original, cancel: false
            };
            for (const h of list) {
                try {
                    await h.fn(ctx);
                } catch (e) {
                    console.error('Plugin (beforeSave):', e);
                }
                if (ctx.cancel) return false;
            }
            if (ctx.text !== original) KodeWeb.replaceText(tab.session, ctx.text);
            return true;
        },
        _fileMenuItems: (path, isDir, name) => fileMenu.filter(i => !i.when || i.when(path, isDir, name)),
        _optionPage: (folder) => optionPages[folder],
        _commands: () => commands.slice(),
        _keyLabel: keyLabel,
        _runCommand(cmd) {
            try { cmd.run(); } catch (e) { showToast('Erro no comando: ' + e.message, 'error'); }
        }
    };

    function ensureTab(path) {
        const t = tabs[path];
        if (!t) return null;
        if (!t.container) {
            let el = document.getElementById(path + '-container');
            if (!el) {
                el = document.createElement('div');
                el.id = path + '-container';
                el.className = 'plugin-container hidden';
                const wrapper = document.querySelector('.editor-wrapper');
                if (wrapper) wrapper.appendChild(el);
            }
            t.container = el;
        }
        if (!t.rendered && t.render) {
            t.rendered = true;
            try { t.render(t.container); } catch (e) { console.error('Plugin (render):', e); }
        }
        return t.container;
    }

    // Commands the IDE itself offers in the palette.
    [
        { id: 'core.save', title: 'Salvar arquivo', key: { win: 'Ctrl-S', mac: 'Command-S' }, run: () => saveActiveFile() },
        { id: 'core.files', title: 'Buscar arquivos', key: { win: 'Ctrl-P', mac: 'Command-P' }, run: () => toggleGlobalSearchModal() },
        { id: 'core.content', title: 'Buscar no conteúdo dos arquivos', key: { win: 'Ctrl-Shift-F', mac: 'Command-Shift-F' }, run: () => openContentSearch() },
        { id: 'core.reopen', title: 'Reabrir aba fechada', key: { win: 'Ctrl-Shift-T', mac: 'Command-Shift-T' }, run: () => reopenClosedTab() },
        { id: 'core.git', title: 'Abrir o Git', run: () => openGitExplorer() },
        { id: 'core.db', title: 'Abrir o Explorador de Banco de Dados', run: () => openDbExplorer() },
        { id: 'core.options', title: 'Abrir Opções', run: () => openOptionsModal() },
        { id: 'core.plugins', title: 'Gerenciar plugins', run: () => { openOptionsModal(); switchOptionsTab('plugins'); } },
        { id: 'core.workspaces', title: 'Gerenciar workspaces', run: () => { openOptionsModal(); switchOptionsTab('env'); } }
    ].forEach(c => { c.core = true; commands.push(c); });

    // Shortcuts of plugin commands outside the editor (Ace handles them inside).
    window.addEventListener('keydown', (e) => {
        if (state.editor && state.editor.isFocused()) return;
        const cmd = commands.find(c => !c.core && c.key && keyMatches(c.key, e));
        if (cmd) {
            e.preventDefault();
            KodeWeb._runCommand(cmd);
        }
    });

    // init.js creates the editor on DOMContentLoaded, and its listener runs before this one.
    document.addEventListener('DOMContentLoaded', () => {
        editorReady = true;
        commands.filter(c => !c.core).forEach(bindAce);
    });

    window.KodeWeb = KodeWeb;
})();
