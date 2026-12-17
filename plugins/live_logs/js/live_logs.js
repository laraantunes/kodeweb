// Logs ao vivo: follows a log file in a tab, grouped by entry, with level filter and
// clickable file:line references.
(function () {
    if (!window.KodeWeb) return;
    const P = 'live_logs';
    const DEFAULTS = { interval: 2, initial_kb: 64, max_entries: 2000, extra: '' };
    const LEVELS = { error: 'Erro', warning: 'Aviso', info: 'Info', debug: 'Debug', other: '' };

    const st = {
        el: null, source: null, offset: -1, entries: [], timer: null, paused: false, busy: false,
        filterLevel: 'all', filterText: '', visible: false, pending: ''
    };

    // Starts of an entry in the formats we know; anything else continues the previous one.
    const STARTS = [
        // Laravel: [2026-12-17 10:00:00] local.ERROR: message
        { re: /^\[(\d{4}-\d\d-\d\d[ T][\d:.]+(?:[+-]\d\d:?\d\d)?)\] [\w-]+\.(\w+): ?(.*)$/, time: 1, level: 2, msg: 3 },
        // PHP: [17-Dec-2026 10:00:00 Europe/Berlin] PHP Fatal error:  message
        { re: /^\[(\d\d-\w{3}-\d{4} [\d:]+(?: [\w/+-]+)?)\] (?:PHP )?([\w ]+?):\s+(.*)$/, time: 1, level: 2, msg: 3 },
        // Apache 2.4: [Wed Dec 17 10:00:00.123 2026] [php:error] [pid 1] message
        { re: /^\[(\w{3} \w{3} \d+ [\d:.]+ \d{4})\] \[(?:[\w]+:)?(\w+)\] (.*)$/, time: 1, level: 2, msg: 3 },
        // KodeWeb: 2026-12-17 10:00:00 - Action [x]: message
        { re: /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) - (.*)$/, time: 1, level: null, msg: 2 },
        // Nginx: 2026/12/17 10:00:00 [error] 1#1: message
        { re: /^(\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d) \[(\w+)\] (.*)$/, time: 1, level: 2, msg: 3 }
    ];

    function normLevel(l) {
        l = (l || '').toLowerCase();
        if (/emerg|alert|crit|error|fatal|parse|exception/.test(l)) return 'error';
        if (/warn/.test(l)) return 'warning';
        if (/notice|info|deprecat|strict/.test(l)) return 'info';
        if (/debug|trace/.test(l)) return 'debug';
        return 'other';
    }

    // cutHead: the text starts in the middle of the file, so the lines before the first
    // entry are the end of an entry we did not read (a loose "#17 ..." stack line).
    function parse(text, cutHead) {
        const out = [];
        let cur = st.entries.length ? st.entries[st.entries.length - 1] : null;
        let continuing = !!cur;
        text.split(/\r?\n/).forEach(line => {
            if (line === '') return;
            for (const f of STARTS) {
                const m = line.match(f.re);
                if (m) {
                    cur = { time: m[f.time], level: f.level ? normLevel(m[f.level]) : (/error|erro|exception|falha/i.test(m[f.msg]) ? 'error' : 'info'), msg: m[f.msg], more: [] };
                    out.push(cur);
                    continuing = false;
                    return;
                }
            }
            if (cur) {
                cur.more.push(line);
                if (continuing) cur.changed = true;
            } else if (!cutHead) {
                cur = { time: '', level: 'other', msg: line, more: [] };
                out.push(cur);
            }
        });
        return out;
    }

    // file paths followed by :line, (line) or " on line N" / " line N"
    const PATH_RE = /((?:[A-Za-z]:)?(?:[\\/]{1,2}[^\s:()"'<>|*?\\/]+)+\.(?:php|js|ts|vue|json|css|env|html|blade\.php))(?::(\d+)|\((\d+)\)| on line (\d+)|, line (\d+))/g;

    function linkify(text) {
        let out = '';
        let last = 0;
        text.replace(PATH_RE, (m, path, l1, l2, l3, l4, idx) => {
            out += KodeWeb.escape(text.slice(last, idx));
            const line = l1 || l2 || l3 || l4;
            const clean = path.replace(/\\\\/g, '\\');
            out += `<span class="kw-link" data-path="${KodeWeb.escape(clean)}" data-line="${line}">${KodeWeb.escape(m)}</span>`;
            last = idx + m.length;
            return m;
        });
        return out + KodeWeb.escape(text.slice(last));
    }

    function matches(e) {
        if (st.filterLevel === 'error' && e.level !== 'error') return false;
        if (st.filterLevel === 'warning' && e.level !== 'error' && e.level !== 'warning') return false;
        if (st.filterText) {
            const t = st.filterText.toLowerCase();
            if (!e.msg.toLowerCase().includes(t) && !e.more.some(l => l.toLowerCase().includes(t))) return false;
        }
        return true;
    }

    function entryEl(e) {
        const row = document.createElement('div');
        row.className = 'kwlog-entry kwlog-' + e.level;
        const head = document.createElement('div');
        head.className = 'kwlog-head';
        head.innerHTML = `
            ${e.more.length ? '<span class="kwlog-arrow">▸</span>' : '<span class="kwlog-arrow"></span>'}
            ${e.time ? `<span class="kwlog-time">${KodeWeb.escape(e.time)}</span>` : ''}
            ${LEVELS[e.level] ? `<span class="kwlog-level">${LEVELS[e.level]}</span>` : ''}
            <span class="kwlog-msg">${linkify(e.msg)}</span>
            ${e.more.length ? `<span class="kw-pill">+${e.more.length} linha${e.more.length === 1 ? '' : 's'}</span>` : ''}`;
        row.appendChild(head);
        if (e.more.length) {
            const more = document.createElement('pre');
            more.className = 'kw-pre kwlog-more hidden';
            more.innerHTML = e.more.map(linkify).join('\n');
            row.appendChild(more);
            head.addEventListener('click', (ev) => {
                if (ev.target.closest('.kw-link')) return;
                more.classList.toggle('hidden');
                row.classList.toggle('open', !more.classList.contains('hidden'));
            });
        }
        e.el = row;
        return row;
    }

    function atBottom(body) {
        return body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    }

    function renderAll() {
        const body = st.el.querySelector('.kwlog-list');
        body.innerHTML = '';
        const frag = document.createDocumentFragment();
        const shown = st.entries.filter(matches);
        shown.forEach(e => frag.appendChild(entryEl(e)));
        body.appendChild(frag);
        if (!shown.length) {
            body.innerHTML = `<div class="kw-ptab-empty">${st.entries.length ? 'Nada com esse filtro.' : 'Nenhuma linha ainda. As novas aparecem aqui assim que forem gravadas.'}</div>`;
        }
        body.scrollTop = body.scrollHeight;
        updateCount();
    }

    function append(newEntries) {
        const body = st.el.querySelector('.kwlog-list');
        const stick = atBottom(body);
        const empty = body.querySelector('.kw-ptab-empty');
        // The last entry may have received more stack lines.
        newEntries.forEach(e => {
            if (!matches(e)) return;
            if (empty && empty.parentNode) empty.remove();
            body.appendChild(entryEl(e));
        });
        st.entries.filter(e => e.changed).forEach(e => {
            e.changed = false;
            if (e.el && e.el.parentNode && matches(e)) e.el.replaceWith(entryEl(e));
        });
        const settings = KodeWeb.settings(P, DEFAULTS);
        const max = Math.max(200, settings.max_entries || 2000);
        if (st.entries.length > max) {
            st.entries.splice(0, st.entries.length - max).forEach(e => e.el && e.el.remove());
        }
        if (stick) body.scrollTop = body.scrollHeight;
        updateCount();
    }

    function updateCount() {
        const errors = st.entries.filter(e => e.level === 'error').length;
        st.el.querySelector('.kwlog-count').textContent = `${st.entries.length} entrada${st.entries.length === 1 ? '' : 's'}` + (errors ? ` · ${errors} erro${errors === 1 ? '' : 's'}` : '');
    }

    function setStatus(text, error) {
        const s = st.el.querySelector('.kwlog-status');
        s.textContent = text;
        s.style.color = error ? 'var(--accent-error)' : '';
    }

    async function poll() {
        if (!st.source || st.busy || st.paused) return;
        st.busy = true;
        try {
            const data = await KodeWeb.api(P, 'tail', { source: st.source, offset: st.offset }, { background: true });
            if (data.reset) {
                st.entries = [];
                renderAll();
                setStatus('O arquivo foi recriado; lendo do início.');
            }
            if (data.skipped && st.offset < 0) setStatus('Mostrando o final do arquivo.');
            st.offset = data.offset;
            if (data.text) {
                const fresh = parse(data.text, !!data.skipped);
                st.entries.push(...fresh);
                append(fresh);
            }
            if (!data.reset && !data.skipped) setStatus(st.paused ? 'Pausado' : 'Acompanhando');
            if (data.more) setTimeout(poll, 50);
        } catch (err) {
            setStatus(err.message, true);
        } finally {
            st.busy = false;
        }
    }

    function startPolling() {
        stopPolling();
        const secs = Math.max(1, Math.min(60, Number(KodeWeb.settings(P, DEFAULTS).interval) || 2));
        st.timer = setInterval(() => { if (!document.hidden) poll(); }, secs * 1000);
        poll();
    }

    function stopPolling() {
        if (st.timer) clearInterval(st.timer);
        st.timer = null;
    }

    function selectSource(id) {
        st.source = id || null;
        st.offset = -1;
        st.entries = [];
        try { localStorage.setItem('kodeweb_live_logs_source', id || ''); } catch (e) {}
        renderAll();
        if (st.source && st.visible) startPolling();
    }

    async function loadSources() {
        const select = st.el.querySelector('.kwlog-source');
        try {
            const data = await KodeWeb.api(P, 'sources');
            const saved = (() => { try { return localStorage.getItem('kodeweb_live_logs_source'); } catch (e) { return ''; } })();
            select.innerHTML = '';
            if (!data.sources.length) {
                select.innerHTML = '<option value="">Nenhum log encontrado</option>';
                selectSource(null);
                return;
            }
            const groups = {};
            data.sources.forEach(s => {
                if (!groups[s.group]) {
                    groups[s.group] = document.createElement('optgroup');
                    groups[s.group].label = s.group;
                    select.appendChild(groups[s.group]);
                }
                const o = document.createElement('option');
                o.value = s.id;
                o.textContent = s.label;
                groups[s.group].appendChild(o);
            });
            const keep = data.sources.find(s => s.id === (st.source || saved));
            select.value = keep ? keep.id : data.sources[0].id;
            if (select.value !== st.source) selectSource(select.value);
        } catch (err) {
            setStatus(err.message, true);
        }
    }

    function render(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">📜 Logs</span>
                    <select class="form-input kwlog-source" title="Arquivo de log"></select>
                    <button type="button" class="btn btn-sm kwlog-reload" title="Procurar logs de novo">⟳</button>
                    <select class="form-input kwlog-level" title="Nível">
                        <option value="all">Todos os níveis</option>
                        <option value="warning">Erros e avisos</option>
                        <option value="error">Só erros</option>
                    </select>
                    <input type="search" class="form-input kw-grow kwlog-filter" placeholder="Filtrar texto…">
                    <button type="button" class="btn btn-sm kwlog-pause">⏸ Pausar</button>
                    <button type="button" class="btn btn-sm kwlog-clear" title="Limpa só esta visão; o arquivo não muda">🧹 Limpar visão</button>
                    <span class="kw-ptab-status kwlog-count"></span>
                    <span class="kw-ptab-status kwlog-status"></span>
                </div>
                <div class="kw-ptab-body kwlog-list"></div>
            </div>`;
        st.el = container;
        container.querySelector('.kwlog-source').addEventListener('change', (e) => selectSource(e.target.value));
        container.querySelector('.kwlog-reload').addEventListener('click', loadSources);
        container.querySelector('.kwlog-level').addEventListener('change', (e) => { st.filterLevel = e.target.value; renderAll(); });
        let t;
        container.querySelector('.kwlog-filter').addEventListener('input', (e) => {
            clearTimeout(t);
            t = setTimeout(() => { st.filterText = e.target.value.trim(); renderAll(); }, 200);
        });
        const pause = container.querySelector('.kwlog-pause');
        pause.addEventListener('click', () => {
            st.paused = !st.paused;
            pause.textContent = st.paused ? '▶ Continuar' : '⏸ Pausar';
            setStatus(st.paused ? 'Pausado' : 'Acompanhando');
            if (!st.paused) poll();
        });
        container.querySelector('.kwlog-clear').addEventListener('click', () => { st.entries = []; renderAll(); });
        container.querySelector('.kwlog-list').addEventListener('click', (e) => {
            const link = e.target.closest('.kw-link');
            if (!link) return;
            KodeWeb.openAbsolute(link.dataset.path, parseInt(link.dataset.line, 10) || 0)
                .catch(err => KodeWeb.toast('Não foi possível abrir: ' + err.message, 'error'));
        });
        renderAll();
        loadSources();
    }

    KodeWeb.addTab(P, {
        title: '📜 Logs',
        render,
        onShow() {
            st.visible = true;
            if (st.source) startPolling();
        },
        onHide() {
            st.visible = false;
            stopPolling();
        },
        onClose() {
            st.visible = false;
            stopPolling();
        }
    });

    const open = () => KodeWeb.openTab(P);
    KodeWeb.addButton('header', { icon: '📜', label: 'Logs ao vivo', onClick: open });
    KodeWeb.addCommand({ id: 'live_logs.open', title: 'Logs ao vivo: abrir', run: open });
    KodeWeb.on('settings:' + P, () => { if (st.el) { loadSources(); if (st.visible && st.source) startPolling(); } });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'interval', label: 'Intervalo de atualização (segundos)', type: 'number', min: 1, max: 60 },
        { key: 'initial_kb', label: 'Quanto ler do final ao abrir um log (KB)', type: 'number', min: 16, max: 1024 },
        { key: 'max_entries', label: 'Máximo de entradas guardadas na aba', type: 'number', min: 200, max: 20000 },
        { key: 'extra', label: 'Outros arquivos de log', type: 'textarea', rows: 3, placeholder: 'meu-site/logs/app.log', help: 'Um por linha, com o caminho relativo ao workspace. Os laravel.log dos projetos, o error log do PHP, o do Apache e o do KodeWeb já entram sozinhos.' }
    ], DEFAULTS));
})();
