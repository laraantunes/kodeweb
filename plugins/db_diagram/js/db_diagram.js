// Diagrama do banco: tables and foreign keys of a saved connection drawn in SVG.
// Drag tables, drag the background to pan, wheel to zoom; positions are kept per database.
(function () {
    if (!window.KodeWeb) return;
    const P = 'db_diagram';
    const DEFAULTS = { infer: true, compact: false };
    const POS_KEY = 'kodeweb_dbdiagram_pos';
    const NS = 'http://www.w3.org/2000/svg';
    const ROW = 18, HEAD = 28, PAD = 10, CHAR = 7.1;
    const st = { el: null, conn: '', db: '', data: null, tables: {}, links: [], view: { x: 40, y: 40, k: 1 }, focus: null, colors: null, root: null };

    const el = (s) => st.el.querySelector(s);
    const esc = (s) => KodeWeb.escape(String(s == null ? '' : s));

    function colors() {
        const cs = getComputedStyle(document.body);
        const v = (n, f) => (cs.getPropertyValue(n) || '').trim() || f;
        return {
            box: v('--bg-secondary', '#1d0c2c'), head: v('--bg-active', '#2c1540'), border: v('--border-color', '#3a2350'),
            text: v('--text-primary', '#e6dcf2'), muted: v('--text-muted', '#9a8cae'), accent: v('--accent', '#b14cff'),
            pk: v('--ink-amber', '#ffc75e'), fk: v('--ink-blue', '#8cc8ff'), bg: v('--bg-primary', '#0b0114')
        };
    }

    // --- data ---
    function savedPositions() {
        try { return (JSON.parse(localStorage.getItem(POS_KEY) || '{}'))[st.conn + '|' + st.db] || null; } catch (e) { return null; }
    }
    function savePositions() {
        let all = {};
        try { all = JSON.parse(localStorage.getItem(POS_KEY) || '{}'); } catch (e) {}
        const pos = {};
        Object.values(st.tables).forEach(t => { pos[t.name] = [Math.round(t.x), Math.round(t.y)]; });
        all[st.conn + '|' + st.db] = pos;
        localStorage.setItem(POS_KEY, JSON.stringify(all));
    }

    // Laravel convention, for databases without real foreign keys: user_id → users.id
    function inferLinks(tables, links) {
        const names = new Set(tables.map(t => t.name));
        const has = new Set(links.map(l => l.from + '.' + l.from_col));
        const out = [];
        tables.forEach(t => t.columns.forEach(([c]) => {
            const m = c.match(/^(.+)_id$/);
            if (!m || has.has(t.name + '.' + c)) return;
            const base = m[1];
            const cands = [base + 's', base + 'es', base.replace(/y$/, 'ies'), base];
            const to = cands.find(n => names.has(n) && n !== t.name);
            if (to) out.push({ from: t.name, from_col: c, to, to_col: 'id', inferred: true });
        }));
        return out;
    }

    function prepare() {
        const s = KodeWeb.settings(P, DEFAULTS);
        const d = st.data;
        const links = d.links.slice();
        if (s.infer) links.push(...inferLinks(d.tables, d.links));
        const fkCols = new Set(links.map(l => l.from + '.' + l.from_col));
        const tables = {};
        d.tables.forEach(t => {
            let cols = t.columns.map(([name, type, pk, nullable]) => ({ name, type: String(type || '').replace(/\s+unsigned/i, ' unsig.'), pk, nullable, fk: fkCols.has(t.name + '.' + name) }));
            const all = cols.length;
            if (s.compact) cols = cols.filter(c => c.pk || c.fk);
            const longest = Math.max(t.name.length + 6, ...cols.map(c => c.name.length + Math.min(22, c.type.length) + 5));
            tables[t.name] = {
                name: t.name, cols, hidden: all - cols.length, rows: t.rows,
                w: Math.max(150, Math.min(340, Math.round(longest * CHAR + PAD * 2))),
                h: HEAD + Math.max(1, cols.length + (all > cols.length ? 1 : 0)) * ROW + 6,
                x: 0, y: 0
            };
        });
        st.tables = tables;
        st.links = links.filter(l => tables[l.from] && tables[l.to]);
    }

    // Layered placement, like ERD tools: referenced tables (parents) on the left, the
    // tables that point at them to the right; tables without relations in a grid below.
    function layout() {
        const list = Object.values(st.tables);
        if (!list.length) return;
        const out = {}, inc = {};
        list.forEach(t => { out[t.name] = new Set(); inc[t.name] = new Set(); });
        st.links.forEach(l => { if (l.from !== l.to) { out[l.from].add(l.to); inc[l.to].add(l.from); } });

        // rank = longest path to a table that points nowhere (cycles are cut)
        const rank = {}, visiting = new Set();
        const rankOf = (name) => {
            if (rank[name] !== undefined) return rank[name];
            if (visiting.has(name)) return 0;
            visiting.add(name);
            let r = 0;
            out[name].forEach(p => { r = Math.max(r, rankOf(p) + 1); });
            visiting.delete(name);
            return (rank[name] = r);
        };
        const linked = list.filter(t => out[t.name].size || inc[t.name].size);
        const alone = list.filter(t => !out[t.name].size && !inc[t.name].size).sort((a, b) => a.name.localeCompare(b.name));
        linked.forEach(t => rankOf(t.name));

        const layers = [];
        linked.forEach(t => { (layers[rank[t.name]] = layers[rank[t.name]] || []).push(t); });
        const deg = (t) => out[t.name].size + inc[t.name].size;
        layers.forEach(L => L.sort((a, b) => deg(b) - deg(a) || a.name.localeCompare(b.name)));

        // a few barycenter sweeps to cross fewer lines
        const pos = {};
        const index = () => layers.forEach(L => L.forEach((t, i) => { pos[t.name] = i / Math.max(1, L.length - 1); }));
        index();
        for (let sweep = 0; sweep < 6; sweep++) {
            const order = sweep % 2 ? layers.slice().reverse() : layers;
            order.forEach(L => {
                const bc = {};
                L.forEach(t => {
                    const nb = [...out[t.name], ...inc[t.name]].filter(n => rank[n] !== rank[t.name]);
                    bc[t.name] = nb.length ? nb.reduce((s, n) => s + pos[n], 0) / nb.length : pos[t.name];
                });
                L.sort((a, b) => bc[a.name] - bc[b.name]);
                L.forEach((t, i) => { pos[t.name] = i / Math.max(1, L.length - 1); });
            });
        }

        // columns; a layer taller than maxH wraps into side-by-side sub-columns
        const area = list.reduce((s, t) => s + (t.w + 90) * (t.h + 28), 0);
        const maxH = Math.max(900, Math.sqrt(area) * 0.9);
        const GAPX = 110, GAPY = 28;
        let x = 0, tallest = 0;
        const columns = [];
        layers.forEach(L => {
            let col = [], h = 0;
            L.forEach(t => {
                if (col.length && h + t.h > maxH) { columns.push(col); col = []; h = 0; }
                col.push(t);
                h += t.h + GAPY;
            });
            if (col.length) columns.push(col);
        });
        columns.forEach(col => {
            const w = Math.max(...col.map(t => t.w));
            const h = col.reduce((s, t) => s + t.h + GAPY, -GAPY);
            tallest = Math.max(tallest, h);
            col.x = x;
            col.h = h;
            x += w + GAPX;
        });
        columns.forEach(col => {
            let y = (tallest - col.h) / 2;
            col.forEach(t => { t.x = col.x; t.y = y; y += t.h + GAPY; });
        });

        // tables without relations: rows below
        const width = Math.max(x - GAPX, 900);
        let ax = 0, ay = linked.length ? tallest + 90 : 0, rowH = 0;
        alone.forEach(t => {
            if (ax && ax + t.w > width) { ax = 0; ay += rowH + GAPY; rowH = 0; }
            t.x = ax; t.y = ay;
            ax += t.w + 40;
            rowH = Math.max(rowH, t.h);
        });
    }

    // --- drawing ---
    function svgEl(tag, attrs, parent) {
        const e = document.createElementNS(NS, tag);
        for (const k in attrs) if (attrs[k] !== '' && attrs[k] != null) e.setAttribute(k, attrs[k]);
        if (parent) parent.appendChild(e);
        return e;
    }

    function colY(t, col) {
        const i = t.cols.findIndex(c => c.name === col);
        return t.y + (i < 0 ? HEAD / 2 : HEAD + i * ROW + ROW / 2 + 3);
    }

    function linkPath(l) {
        const a = st.tables[l.from], b = st.tables[l.to];
        const ya = colY(a, l.from_col), yb = colY(b, l.to_col);
        if (a === b) {
            const x = a.x + a.w;
            return `M${x},${ya} C${x + 50},${ya} ${x + 50},${yb} ${x},${yb}`;
        }
        const aRight = a.x + a.w / 2 < b.x + b.w / 2;
        const x1 = aRight ? a.x + a.w : a.x;
        const x2 = aRight ? b.x : b.x + b.w;
        const bend = Math.max(40, Math.abs(x2 - x1) / 2);
        return `M${x1},${ya} C${x1 + (aRight ? bend : -bend)},${ya} ${x2 + (aRight ? -bend : bend)},${yb} ${x2},${yb}`;
    }

    function related(name) {
        const set = new Set([name]);
        st.links.forEach(l => { if (l.from === name) set.add(l.to); if (l.to === name) set.add(l.from); });
        return set;
    }

    function draw() {
        const c = st.colors = colors();
        const svg = el('svg');
        svg.innerHTML = '';
        const defs = svgEl('defs', {}, svg);
        const mk = (id, color) => {
            const m = svgEl('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
            svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: color }, m);
        };
        mk('kwdg-arrow', c.accent);
        mk('kwdg-arrow-i', c.muted);
        const g = svgEl('g', { class: 'kwdg-root' }, svg);
        st.root = g;
        const focusSet = st.focus ? related(st.focus) : null;
        const linksG = svgEl('g', {}, g);
        st.links.forEach((l, i) => {
            const on = !focusSet || l.from === st.focus || l.to === st.focus;
            const p = svgEl('path', {
                d: linkPath(l), fill: 'none', 'data-link': i,
                stroke: l.inferred ? c.muted : c.accent, 'stroke-width': on && focusSet ? 2.2 : 1.4,
                'stroke-dasharray': l.inferred ? '5 4' : '', opacity: on ? (l.inferred ? 0.7 : 0.85) : 0.08,
                'marker-end': `url(#${l.inferred ? 'kwdg-arrow-i' : 'kwdg-arrow'})`
            }, linksG);
            const t = svgEl('title', {}, p);
            t.textContent = `${l.from}.${l.from_col} → ${l.to}.${l.to_col}${l.inferred ? ' (deduzida pelo nome)' : ''}`;
        });
        Object.values(st.tables).forEach(t => {
            const dim = focusSet && !focusSet.has(t.name);
            const tg = svgEl('g', { class: 'kwdg-table', 'data-table': t.name, transform: `translate(${t.x},${t.y})`, opacity: dim ? 0.25 : 1 }, g);
            svgEl('rect', { width: t.w, height: t.h, rx: 7, fill: c.box, stroke: st.focus === t.name ? c.accent : c.border, 'stroke-width': st.focus === t.name ? 2 : 1 }, tg);
            svgEl('path', { d: `M0,7 a7,7 0 0 1 7,-7 h${t.w - 14} a7,7 0 0 1 7,7 v${HEAD - 7} h-${t.w} z`, fill: c.head }, tg);
            const title = svgEl('text', { x: PAD, y: 18, fill: c.text, 'font-size': 12.5, 'font-weight': 700, 'font-family': 'Inter, sans-serif' }, tg);
            title.textContent = t.name;
            if (t.rows != null) {
                const r = svgEl('text', { x: t.w - PAD, y: 18, fill: c.muted, 'font-size': 10, 'text-anchor': 'end', 'font-family': 'Inter, sans-serif' }, tg);
                r.textContent = '~' + t.rows.toLocaleString('pt-BR');
                const tip = svgEl('title', {}, r);
                tip.textContent = 'Linhas (estimativa do banco)';
            }
            t.cols.forEach((col, i) => {
                const y = HEAD + i * ROW + 13;
                const name = svgEl('text', { x: PAD, y, fill: col.pk ? c.pk : col.fk ? c.fk : c.text, 'font-size': 11.5, 'font-family': "'Fira Code', Consolas, monospace" }, tg);
                name.textContent = (col.pk ? '🔑 ' : col.fk ? '↗ ' : '') + col.name + (col.nullable ? '?' : '');
                const type = svgEl('text', { x: t.w - PAD, y, fill: c.muted, 'font-size': 10.5, 'text-anchor': 'end', 'font-family': "'Fira Code', Consolas, monospace" }, tg);
                type.textContent = col.type.length > 22 ? col.type.slice(0, 21) + '…' : col.type;
            });
            if (t.hidden) {
                const more = svgEl('text', { x: PAD, y: HEAD + t.cols.length * ROW + 13, fill: c.muted, 'font-size': 10.5, 'font-family': 'Inter, sans-serif' }, tg);
                more.textContent = `+${t.hidden} coluna${t.hidden === 1 ? '' : 's'}`;
            }
        });
        applyView();
        const real = st.links.filter(l => !l.inferred).length, inf = st.links.length - real;
        el('.kwdg-legend').textContent = `${Object.keys(st.tables).length} tabelas · ${real} chave${real === 1 ? '' : 's'} estrangeira${real === 1 ? '' : 's'}` + (inf ? ` · ${inf} deduzida${inf === 1 ? '' : 's'} pelo nome (tracejada${inf === 1 ? '' : 's'})` : '') + ' · 🔑 primária · ↗ estrangeira · ? aceita nulo · clique numa tabela para ver as relações dela';
    }

    function redrawTable(name) {
        const t = st.tables[name];
        const g = st.root.querySelector(`[data-table="${CSS.escape(name)}"]`);
        if (g) g.setAttribute('transform', `translate(${t.x},${t.y})`);
        st.links.forEach((l, i) => {
            if (l.from !== name && l.to !== name) return;
            const p = st.root.querySelector(`[data-link="${i}"]`);
            if (p) p.setAttribute('d', linkPath(l));
        });
    }

    function applyView() {
        if (st.root) st.root.setAttribute('transform', `translate(${st.view.x},${st.view.y}) scale(${st.view.k})`);
        const z = el('.kwdg-zoom-level');
        if (z) z.textContent = Math.round(st.view.k * 100) + '%';
    }

    function fit() {
        const list = Object.values(st.tables);
        if (!list.length) return;
        const stage = el('.kwdg-stage').getBoundingClientRect();
        if (!stage.width) return;
        const maxX = Math.max(...list.map(t => t.x + t.w)), maxY = Math.max(...list.map(t => t.y + t.h));
        const k = Math.max(0.3, Math.min(1.2, Math.min((stage.width - 40) / maxX, (stage.height - 60) / maxY)));
        st.view = { k, x: Math.max(20, (stage.width - maxX * k) / 2), y: Math.max(20, (stage.height - maxY * k) / 2) };
        applyView();
    }

    function centerOn(name) {
        const t = st.tables[name];
        if (!t) return;
        const stage = el('.kwdg-stage').getBoundingClientRect();
        const k = Math.max(st.view.k, 0.8);
        // a table taller than the screen shows from its title
        const y = t.h * k > stage.height - 40 ? 20 - t.y * k : stage.height / 2 - (t.y + t.h / 2) * k;
        st.view = { k, x: stage.width / 2 - (t.x + t.w / 2) * k, y };
        applyView();
    }

    // --- interaction ---
    function bindStage() {
        const stage = el('.kwdg-stage');
        let drag = null;
        const point = (e) => {
            const r = stage.getBoundingClientRect();
            return { x: (e.clientX - r.left - st.view.x) / st.view.k, y: (e.clientY - r.top - st.view.y) / st.view.k };
        };
        stage.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || e.target.closest('.kwdg-zoom')) return;
            const tg = e.target.closest('.kwdg-table');
            stage.setPointerCapture(e.pointerId);
            if (tg) {
                const t = st.tables[tg.getAttribute('data-table')];
                const p = point(e);
                drag = { type: 'table', t, ox: p.x - t.x, oy: p.y - t.y, moved: false, sx: e.clientX, sy: e.clientY };
            } else {
                drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: st.view.x, vy: st.view.y, moved: false };
                stage.classList.add('panning');
            }
        });
        stage.addEventListener('pointermove', (e) => {
            if (!drag) return;
            if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3) drag.moved = true;
            if (!drag.moved) return;
            if (drag.type === 'table') {
                const p = point(e);
                drag.t.x = p.x - drag.ox;
                drag.t.y = p.y - drag.oy;
                redrawTable(drag.t.name);
            } else {
                st.view.x = drag.vx + (e.clientX - drag.sx);
                st.view.y = drag.vy + (e.clientY - drag.sy);
                applyView();
            }
        });
        const end = () => {
            if (!drag) return;
            stage.classList.remove('panning');
            if (drag.type === 'table') {
                if (drag.moved) savePositions();
                else { st.focus = st.focus === drag.t.name ? null : drag.t.name; draw(); } // a click shows its relations
            } else if (!drag.moved && st.focus) {
                st.focus = null;
                draw();
            }
            drag = null;
        };
        stage.addEventListener('pointerup', end);
        stage.addEventListener('pointercancel', end);
        stage.addEventListener('wheel', (e) => {
            e.preventDefault();
            const r = stage.getBoundingClientRect();
            const mx = e.clientX - r.left, my = e.clientY - r.top;
            const k = Math.max(0.1, Math.min(2.5, st.view.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
            st.view.x = mx - (mx - st.view.x) * (k / st.view.k);
            st.view.y = my - (my - st.view.y) * (k / st.view.k);
            st.view.k = k;
            applyView();
        }, { passive: false });
    }

    function zoomBy(f) {
        const r = el('.kwdg-stage').getBoundingClientRect();
        const k = Math.max(0.1, Math.min(2.5, st.view.k * f));
        st.view.x = r.width / 2 - (r.width / 2 - st.view.x) * (k / st.view.k);
        st.view.y = r.height / 2 - (r.height / 2 - st.view.y) * (k / st.view.k);
        st.view.k = k;
        applyView();
    }

    // --- export ---
    function exportSvg() {
        const list = Object.values(st.tables);
        if (!list.length) return null;
        const maxX = Math.max(...list.map(t => t.x + t.w)) + 40, maxY = Math.max(...list.map(t => t.y + t.h)) + 40;
        const clone = el('svg').cloneNode(true);
        clone.setAttribute('xmlns', NS);
        clone.setAttribute('width', maxX);
        clone.setAttribute('height', maxY);
        clone.setAttribute('viewBox', `0 0 ${maxX} ${maxY}`);
        clone.removeAttribute('style');
        clone.querySelector('.kwdg-root').setAttribute('transform', 'translate(20,20)');
        clone.querySelectorAll('[opacity]').forEach(n => n.removeAttribute('opacity')); // export without the focus dimming
        const bg = document.createElementNS(NS, 'rect');
        bg.setAttribute('width', '100%');
        bg.setAttribute('height', '100%');
        bg.setAttribute('fill', st.colors.bg);
        clone.insertBefore(bg, clone.firstChild);
        return { text: new XMLSerializer().serializeToString(clone), w: maxX, h: maxY };
    }
    function download(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    function fileBase() { return ('diagrama-' + (st.db || 'banco')).replace(/[^\w.-]+/g, '_'); }
    function saveSvg() {
        const s = exportSvg();
        if (s) download(new Blob([s.text], { type: 'image/svg+xml' }), fileBase() + '.svg');
    }
    function savePng() {
        const s = exportSvg();
        if (!s) return;
        const scale = Math.min(2, 12000 / Math.max(s.w, s.h));
        const img = new Image();
        img.onload = () => {
            const cv = document.createElement('canvas');
            cv.width = Math.round(s.w * scale);
            cv.height = Math.round(s.h * scale);
            const ctx = cv.getContext('2d');
            ctx.scale(scale, scale);
            ctx.drawImage(img, 0, 0);
            cv.toBlob(b => b && download(b, fileBase() + '.png'), 'image/png');
        };
        img.onerror = () => KodeWeb.toast('Não consegui gerar o PNG; use o SVG.', 'error');
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.text);
    }

    // --- loading ---
    function apiGet(action, params) {
        const url = getApiUrl(action);
        const qs = new URLSearchParams(Object.assign({ action }, params)).toString();
        return fetch(url + (url.includes('?') ? '&' : '?') + qs).then(r => r.json());
    }

    async function loadConnections() {
        const sel = el('.kwdg-conn');
        try {
            const data = await apiGet('db_connections_list', {});
            const list = (data.connections || []).filter(c => ['mysql', 'pgsql', 'sqlite'].includes(c.driver));
            if (!list.length) {
                sel.innerHTML = '<option value="">Nenhuma conexão de banco salva</option>';
                showMsg('Salve uma conexão MySQL, PostgreSQL ou SQLite no painel Banco de Dados.');
                return;
            }
            sel.innerHTML = list.map(c => `<option value="${esc(c.id)}">${esc(c.name || c.id)}</option>`).join('');
            const ex = document.getElementById('db-explorer-connection-select');
            const want = st.conn || (ex && ex.value) || (typeof state !== 'undefined' && state.activeConnectionId) || '';
            st.conn = list.some(c => c.id === want) ? want : list[0].id;
            sel.value = st.conn;
            await loadDatabases(true);
        } catch (err) {
            sel.innerHTML = '<option value="">Erro</option>';
            showMsg(err.message);
        }
    }

    async function loadDatabases(first) {
        const sel = el('.kwdg-db');
        sel.innerHTML = '<option>…</option>';
        try {
            const data = await apiGet('db_list_databases', { connection_id: st.conn });
            if (!data.success) throw new Error(data.message);
            const sys = /^(information_schema|performance_schema|mysql|sys|phpmyadmin|postgres|template\d)$/i;
            const list = (data.databases || []).filter(d => !sys.test(d));
            sel.innerHTML = list.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('') || '<option value="">(padrão da conexão)</option>';
            const ex = typeof state !== 'undefined' && state.dbExplorer && state.dbExplorer.selectedDb;
            st.db = (first && ex && list.includes(ex)) ? ex : (list.includes(st.db) ? st.db : (list[0] || ''));
            sel.value = st.db;
        } catch (err) {
            sel.innerHTML = '<option value="">(padrão da conexão)</option>';
            st.db = '';
        }
        loadSchema();
    }

    function showMsg(text) {
        const m = el('.kwdg-msg');
        m.textContent = text;
        m.style.display = text ? 'flex' : 'none';
    }

    let loadSeq = 0;
    async function loadSchema(keepView) {
        const my = ++loadSeq; // switching databases quickly: only the last answer counts
        showMsg('Lendo o banco…');
        st.focus = null;
        try {
            const data = await KodeWeb.api(P, 'schema', { connection_id: st.conn, database: st.db }, { background: true });
            if (my !== loadSeq) return;
            st.data = data;
            if (!st.data.tables.length) {
                el('svg').innerHTML = '';
                st.tables = {};
                el('.kwdg-legend').textContent = '';
                showMsg('Nenhuma tabela neste banco.');
                return;
            }
            showMsg('');
            build(keepView);
            if (st.data.truncated) KodeWeb.toast('Banco grande: o diagrama mostra as primeiras 400 tabelas.', 'info');
        } catch (err) {
            if (my !== loadSeq) return;
            el('svg').innerHTML = '';
            st.tables = {};
            el('.kwdg-legend').textContent = '';
            showMsg(err.message);
        }
    }

    function build(keepView) {
        prepare();
        const pos = savedPositions();
        const names = Object.keys(st.tables);
        if (pos && names.every(n => pos[n])) {
            Object.values(st.tables).forEach(t => { [t.x, t.y] = pos[t.name]; });
        } else {
            layout();
            if (pos) Object.values(st.tables).forEach(t => { if (pos[t.name]) [t.x, t.y] = pos[t.name]; });
        }
        draw();
        if (!keepView) fit();
    }

    document.addEventListener('kodeweb-theme', () => { if (st.el && st.el.isConnected && st.data) draw(); });

    function renderTab(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">🗺️ Diagrama</span>
                    <select class="form-input kwdg-conn" title="Conexão"></select>
                    <select class="form-input kwdg-db" title="Banco"></select>
                    <button type="button" class="btn btn-sm kwdg-reload" title="Ler o banco de novo">⟳</button>
                    <span class="kwdg-bar-sep"></span>
                    <input type="text" class="form-input kwdg-search" placeholder="Achar tabela…" list="kwdg-tables" spellcheck="false">
                    <datalist id="kwdg-tables"></datalist>
                    <button type="button" class="btn btn-sm kwdg-compact" title="Mostrar só as colunas de chave (primárias e estrangeiras)">🔑 Só chaves</button>
                    <button type="button" class="btn btn-sm kwdg-relayout" title="Organizar as tabelas de novo">✨ Reorganizar</button>
                    <span class="kwdg-bar-sep"></span>
                    <button type="button" class="btn btn-sm kwdg-svg" title="Baixar como SVG">⬇ SVG</button>
                    <button type="button" class="btn btn-sm kwdg-png" title="Baixar como PNG">⬇ PNG</button>
                </div>
                <div class="kwdg-stage">
                    <svg></svg>
                    <div class="kw-ptab-empty kwdg-msg" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none"></div>
                    <div class="kwdg-legend"></div>
                    <div class="kwdg-zoom">
                        <button type="button" class="btn btn-sm" data-z="out" title="Diminuir">−</button>
                        <button type="button" class="btn btn-sm kwdg-zoom-level" data-z="fit" title="Caber na tela">100%</button>
                        <button type="button" class="btn btn-sm" data-z="in" title="Aumentar">+</button>
                    </div>
                </div>
            </div>`;
        st.el = container;
        bindStage();
        el('.kwdg-conn').addEventListener('change', (e) => { st.conn = e.target.value; loadDatabases(false); });
        el('.kwdg-db').addEventListener('change', (e) => { st.db = e.target.value; loadSchema(); });
        el('.kwdg-reload').addEventListener('click', () => loadSchema(true));
        el('.kwdg-relayout').addEventListener('click', () => {
            if (!st.data || !Object.keys(st.tables).length) return;
            layout();
            savePositions();
            draw();
            fit();
        });
        const compactBtn = el('.kwdg-compact');
        const syncCompact = () => compactBtn.classList.toggle('btn-primary', !!KodeWeb.settings(P, DEFAULTS).compact);
        syncCompact();
        compactBtn.addEventListener('click', () => {
            const s = Object.assign({}, DEFAULTS, KodeWeb.settings(P, DEFAULTS));
            s.compact = !s.compact;
            KodeWeb.saveSettings(P, s);
        });
        el('.kwdg-svg').addEventListener('click', saveSvg);
        el('.kwdg-png').addEventListener('click', savePng);
        el('.kwdg-zoom').addEventListener('click', (e) => {
            const z = e.target.closest('[data-z]');
            if (!z) return;
            if (z.dataset.z === 'fit') fit(); else zoomBy(z.dataset.z === 'in' ? 1.2 : 1 / 1.2);
        });
        const search = el('.kwdg-search');
        search.addEventListener('focus', () => {
            el('#kwdg-tables').innerHTML = Object.keys(st.tables).sort().map(n => `<option value="${esc(n)}">`).join('');
        });
        const go = () => {
            const q = search.value.trim().toLowerCase();
            if (!q) return;
            const names = Object.keys(st.tables);
            const name = names.find(n => n.toLowerCase() === q) || names.find(n => n.toLowerCase().includes(q));
            if (!name) { KodeWeb.toast('Nenhuma tabela com esse nome.', 'info'); return; }
            st.focus = name;
            draw();
            centerOn(name);
        };
        search.addEventListener('change', go);
        search.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        // Compact changes the box sizes: keep the positions, redraw.
        KodeWeb.on('settings:' + P, () => { syncCompact(); if (st.data && st.data.tables.length) build(true); });
        loadConnections();
    }

    KodeWeb.addTab(P, { title: '🗺️ Diagrama', render: renderTab });
    KodeWeb.addButton('header', { icon: '🗺️', label: 'Diagrama do banco', onClick: () => KodeWeb.openTab(P) });
    KodeWeb.addCommand({ id: 'db_diagram.open', title: 'Diagrama do banco: abrir', run: () => KodeWeb.openTab(P) });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'infer', label: 'Deduzir relações pelo nome da coluna', type: 'checkbox', help: 'Para bancos sem chave estrangeira de verdade: user_id liga em users.id. Aparecem tracejadas.' },
        { key: 'compact', label: 'Mostrar só as colunas de chave', type: 'checkbox', help: 'Também pelo botão 🔑 da barra.' }
    ], DEFAULTS));
})();
