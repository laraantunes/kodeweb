// Cliente HTTP: .http / .rest files (REST Client / JetBrains format). ▶ in the gutter or
// Ctrl+Enter sends the request under the cursor; the response opens in a pane beside the code.
(function () {
    if (!window.KodeWeb) return;
    const P = 'http_client';
    const DEFAULTS = { timeout: 30, verify_ssl: true, follow: false };
    const ENV_KEY = 'kodeweb_http_env';
    const st = {
        wanted: false, pane: null, btn: null, tab: null, envs: {}, envFiles: [], dotenv: {}, envDir: null,
        named: {}, history: [], current: null, view: 'body', decorated: [], decoSession: null, timer: null, sending: false
    };

    const isHttp = (n) => /\.(http|rest)$/i.test(n || '');
    const esc = (s) => KodeWeb.escape(String(s == null ? '' : s));
    const editorEl = () => document.getElementById('editor');

    // --- parsing ---
    const METHOD_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(\S.*?)(?:\s+HTTP\/[\d.]+)?\s*$/i;

    function parse(text) {
        const lines = text.split(/\r?\n/);
        const vars = {};
        const blocks = [];
        let cur = { start: 0, lines: [] };
        lines.forEach((line, i) => {
            if (/^###/.test(line)) {
                blocks.push(cur);
                cur = { start: i + 1, lines: [], title: line.replace(/^###\s*/, '').trim() };
                return;
            }
            const v = line.match(/^\s*@([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/);
            if (v) { vars[v[1]] = v[2]; return; }
            cur.lines.push([i, line]);
        });
        blocks.push(cur);
        const requests = [];
        blocks.forEach(b => {
            let name = '', reqRow = -1, method = '', url = '';
            let idx = 0;
            for (; idx < b.lines.length; idx++) {
                const [row, line] = b.lines[idx];
                const t = line.trim();
                const nm = t.match(/^(?:#|\/\/)\s*@name\s+(\S+)/);
                if (nm) { name = nm[1]; continue; }
                if (t === '' || t.startsWith('#') || t.startsWith('//')) continue;
                const m = t.match(METHOD_RE);
                if (m) { method = m[1].toUpperCase(); url = m[2]; }
                else if (/^(https?:\/\/|\{\{)/i.test(t)) { method = 'GET'; url = t; }
                else break;
                reqRow = row;
                idx++;
                break;
            }
            if (reqRow < 0) return;
            // query lines right below the request line: ?a=1 / &b=2
            while (idx < b.lines.length && /^\s*[?&]/.test(b.lines[idx][1])) { url += b.lines[idx][1].trim(); idx++; }
            const headers = [];
            for (; idx < b.lines.length; idx++) {
                const line = b.lines[idx][1];
                if (line.trim() === '') { idx++; break; }
                if (/^\s*(#|\/\/)/.test(line)) continue;
                const h = line.match(/^\s*([^:\s][^:]*?)\s*:\s*(.*)$/);
                if (h) headers.push([h[1], h[2]]);
            }
            const bodyLines = b.lines.slice(idx).map(x => x[1]);
            while (bodyLines.length && bodyLines[bodyLines.length - 1].trim() === '') bodyLines.pop();
            // trailing comments after the body belong to the next request, not to this one
            while (bodyLines.length && /^\s*(#|\/\/)/.test(bodyLines[bodyLines.length - 1])) bodyLines.pop();
            const endRow = b.lines.length ? b.lines[b.lines.length - 1][0] : reqRow;
            requests.push({ row: reqRow, start: b.start, end: endRow, name, title: b.title || '', method, url, headers, body: bodyLines.join('\n') });
        });
        return { vars, requests };
    }

    // --- variables ---
    function uuid() {
        if (crypto.randomUUID) return crypto.randomUUID();
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
    }

    function pick(obj, path) {
        let cur = obj;
        for (const part of path.replace(/^\$\.?/, '').split(/\.|\[(\d+)\]/).filter(p => p !== undefined && p !== '')) {
            if (cur == null) return undefined;
            cur = cur[part];
        }
        return cur;
    }

    function dynamic(name) {
        const [fn, ...args] = name.trim().split(/\s+/);
        switch (fn) {
            case '$uuid': case '$guid': case '$random.uuid': return uuid();
            case '$timestamp': return String(Math.floor(Date.now() / 1000));
            case '$isoTimestamp': return new Date().toISOString();
            case '$randomInt': {
                const min = parseInt(args[0] || '0', 10), max = parseInt(args[1] || '1000', 10);
                return String(Math.floor(min + Math.random() * (max - min)));
            }
            case '$random.integer': return String(Math.floor(Math.random() * 1000));
            case '$dotenv': return st.dotenv[args[0]] !== undefined ? st.dotenv[args[0]] : null;
        }
        return null;
    }

    function resolver(fileVars) {
        const env = st.envs[currentEnv()] || {};
        const missing = new Set();
        const resolve = (text, depth) => String(text).replace(/\{\{\s*([^}]+?)\s*\}\}/g, (all, key) => {
            if (depth > 6) return all;
            if (key.startsWith('$')) {
                const d = dynamic(key);
                if (d === null) { missing.add(key); return all; }
                return d;
            }
            const ref = key.match(/^([\w-]+)\.response\.(body|headers)(?:\.(.*))?$/);
            if (ref) {
                const r = st.named[ref[1]];
                if (!r) { missing.add(key + ' (envie a requisição ' + ref[1] + ' antes)'); return all; }
                if (ref[2] === 'headers') {
                    const h = r.headers.find(([k]) => k.toLowerCase() === String(ref[3] || '').toLowerCase());
                    return h ? h[1] : (missing.add(key), all);
                }
                if (!ref[3] || ref[3] === '*') return r.raw;
                const v = pick(r.json, ref[3]);
                if (v === undefined) { missing.add(key); return all; }
                return typeof v === 'object' ? JSON.stringify(v) : String(v);
            }
            if (Object.prototype.hasOwnProperty.call(fileVars, key)) return resolve(fileVars[key], depth + 1);
            if (Object.prototype.hasOwnProperty.call(env, key)) return resolve(env[key], depth + 1);
            missing.add(key);
            return all;
        });
        return { resolve: (t) => resolve(t, 0), missing };
    }

    // --- environments ---
    function currentEnv() {
        const saved = localStorage.getItem(ENV_KEY) || '';
        return st.envs[saved] ? saved : (Object.keys(st.envs)[0] || '');
    }

    async function loadEnvs(path) {
        const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        if (st.envDir === dir) return;
        st.envDir = dir;
        try {
            const res = await KodeWeb.api(P, 'envs', { path }, { background: true });
            st.envs = res.envs || {};
            st.envFiles = res.files || [];
            st.dotenv = res.dotenv || {};
        } catch (err) {
            st.envs = {};
            st.envFiles = [];
            st.dotenv = {};
            KodeWeb.toast(err.message, 'error');
        }
        renderEnvSelect();
    }

    function renderEnvSelect() {
        if (!st.pane) return;
        const sel = st.pane.querySelector('.kw-http-env');
        const names = Object.keys(st.envs);
        sel.innerHTML = names.length ? names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') : '<option value="">sem ambiente</option>';
        sel.value = currentEnv();
        sel.title = st.envFiles.length ? 'De ' + st.envFiles.join(' e ') : 'Crie um http-client.env.json ao lado do arquivo: { "local": { "baseUrl": "http://localhost" } }';
    }

    // --- gutter ▶ ---
    function decorate() {
        const tab = st.tab;
        if (st.decoSession) st.decorated.forEach(r => st.decoSession.removeGutterDecoration(r, 'kw-http-run'));
        st.decorated = [];
        st.decoSession = null;
        if (!tab || !isHttp(tab.name)) return;
        const { requests } = parse(tab.session.getValue());
        requests.forEach(r => tab.session.addGutterDecoration(r.row, 'kw-http-run'));
        st.decorated = requests.map(r => r.row);
        st.decoSession = tab.session;
    }

    function requestAt(row) {
        const tab = KodeWeb.activeTab();
        if (!tab || !isHttp(tab.name)) return null;
        const parsed = parse(tab.session.getValue());
        const req = parsed.requests.find(r => row >= r.start && row <= r.end) || parsed.requests.filter(r => r.row <= row).pop() || parsed.requests[0];
        return req ? { req, vars: parsed.vars, tab } : null;
    }

    // --- sending ---
    async function send(row) {
        const ed = KodeWeb.editor();
        const found = requestAt(row !== undefined ? row : ed.getCursorPosition().row);
        if (!found) { KodeWeb.toast('Nenhuma requisição neste arquivo. Escreva, por exemplo: GET https://httpbin.org/get', 'info'); return; }
        if (st.sending) return;
        await loadEnvs(found.tab.path);
        const { req, vars } = found;
        const r = resolver(vars);
        const url = r.resolve(req.url);
        const headers = req.headers.map(([k, v]) => [k, r.resolve(v)]);
        let body = r.resolve(req.body);
        const ctype = (headers.find(([k]) => k.toLowerCase() === 'content-type') || [])[1] || '';
        if (/x-www-form-urlencoded/i.test(ctype)) body = body.split(/\r?\n/).map(s => s.trim()).join('');
        if (r.missing.size) {
            KodeWeb.toast('Variável sem valor: ' + [...r.missing].join(', '), 'error');
            return;
        }
        st.wanted = true;
        sync();
        st.sending = true;
        renderLoading(req.method, url);
        try {
            const res = await KodeWeb.api(P, 'send', { method: req.method, url, headers: JSON.stringify(headers), body }, { background: true });
            res.method = req.method;
            res.request_url = url;
            res.request_headers = headers;
            res.request_body = body;
            res.at = new Date();
            res.label = (req.name || req.title || (req.method + ' ' + url.replace(/^https?:\/\//, ''))).slice(0, 60);
            if (!res.binary) { try { res.json = JSON.parse(res.body); } catch (e) { res.json = null; } }
            if (req.name) st.named[req.name] = { headers: res.headers, raw: res.body, json: res.json };
            st.history.unshift(res);
            st.history = st.history.slice(0, 20);
            st.current = res;
            renderResponse();
        } catch (err) {
            st.current = { error: err.message, method: req.method, request_url: url, at: new Date(), label: req.method + ' ' + url };
            renderResponse();
        } finally {
            st.sending = false;
        }
    }

    // --- pane ---
    function build() {
        if (st.pane) return;
        const w = editorEl() && editorEl().parentElement;
        if (!w) return;
        st.btn = document.createElement('button');
        st.btn.id = 'kw-http-btn';
        st.btn.type = 'button';
        st.btn.className = 'hidden';
        st.btn.innerHTML = '<span>🌐</span> Respostas';
        st.btn.title = 'Mostrar as respostas (▶ na margem ou Ctrl+Enter envia a requisição do cursor)';
        st.btn.addEventListener('click', () => { st.wanted = true; sync(); });
        w.appendChild(st.btn);

        st.pane = document.createElement('div');
        st.pane.id = 'kw-http-pane';
        st.pane.className = 'kw-side-pane hidden';
        st.pane.innerHTML = `
            <div class="kw-http-bar">
                <button type="button" class="btn btn-sm btn-primary" data-act="send" title="Enviar a requisição do cursor (Ctrl+Enter)">▶ Enviar</button>
                <select class="form-input kw-http-env" title="Ambiente"></select>
                <select class="form-input kw-http-hist" title="Respostas anteriores"></select>
                <span class="kw-http-grow"></span>
                <button type="button" class="btn btn-sm" data-act="close" title="Fechar o painel">✕</button>
            </div>
            <div class="kw-http-main" style="display:flex;flex-direction:column;flex:1;min-height:0"></div>`;
        w.appendChild(st.pane);
        st.pane.querySelector('.kw-http-env').addEventListener('change', (e) => localStorage.setItem(ENV_KEY, e.target.value));
        st.pane.querySelector('.kw-http-hist').addEventListener('change', (e) => {
            st.current = st.history[parseInt(e.target.value, 10)] || st.current;
            renderResponse();
        });
        st.pane.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]');
            if (act && act.dataset.act === 'send') send();
            if (act && act.dataset.act === 'close') { st.wanted = false; sync(); }
            const v = e.target.closest('[data-view]');
            if (v) { st.view = v.dataset.view; renderResponse(); }
            if (e.target.closest('.kw-http-copy') && st.current && !st.current.error) {
                const text = st.view === 'headers' ? st.current.headers.map(([k, v]) => k + ': ' + v).join('\n') : pretty(st.current);
                navigator.clipboard.writeText(text).then(() => KodeWeb.toast('Copiado.', 'success'));
            }
        });
        const ed = KodeWeb.editor();
        if (ed) {
            ed.on('gutterclick', (e) => {
                const target = e.domEvent.target;
                if (!target.closest || !target.closest('.kw-http-run')) return;
                const row = e.getDocumentPosition().row;
                e.stop();
                send(row);
            });
            // Ctrl+Enter only in .http files; elsewhere the key goes on to whatever uses it.
            ed.commands.addCommand({
                name: 'kw-http-send-enter',
                bindKey: { win: 'Ctrl-Enter', mac: 'Command-Enter' },
                isAvailable: () => { const t = KodeWeb.activeTab(); return !!(t && isHttp(t.name)); },
                exec: () => send()
            });
        }
        renderEmpty();
    }

    function renderEmpty() {
        const main = st.pane.querySelector('.kw-http-main');
        main.innerHTML = `<div class="kw-http-empty">
            Clique no <b style="color:var(--ink-green, #7ee2a8)">▶</b> da margem ou aperte <code>Ctrl+Enter</code> numa requisição. Formato:
<pre>@baseUrl = http://localhost/api

### Listar
GET {{baseUrl}}/users?page=1
Accept: application/json

### Entrar
# @name login
POST {{baseUrl}}/login
Content-Type: application/json

{"email": "a@b.com", "password": "{{$dotenv TEST_PASSWORD}}"}

### Usar o token da anterior
GET {{baseUrl}}/me
Authorization: Bearer {{login.response.body.token}}</pre>
            Ambientes ficam num <code>http-client.env.json</code> ao lado do arquivo, com segredos no <code>http-client.private.env.json</code>. Também valem <code>{{$uuid}}</code>, <code>{{$timestamp}}</code>, <code>{{$isoTimestamp}}</code>, <code>{{$randomInt 1 100}}</code> e <code>{{$dotenv NOME}}</code>.
        </div>`;
    }

    function renderLoading(method, url) {
        const main = st.pane.querySelector('.kw-http-main');
        main.innerHTML = `<div class="kw-http-summary"><span class="kw-http-meta">Enviando…</span><span class="kw-http-reqline">${esc(method)} ${esc(url)}</span></div>`;
    }

    function highlightJson(text) {
        return esc(text).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g, (m, str, colon, lit, num) => {
            if (str) return colon ? `<span class="kj-j-key">${str}</span>${colon}` : `<span class="kj-j-str">${str}</span>`;
            if (lit) return `<span class="kj-j-lit">${lit}</span>`;
            return `<span class="kj-j-num">${num}</span>`;
        });
    }

    function pretty(res) {
        if (res.json !== null && res.json !== undefined) return JSON.stringify(res.json, null, 2);
        return res.body || '';
    }

    function size(n) {
        return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1).replace('.', ',') + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
    }

    function renderResponse() {
        const hist = st.pane.querySelector('.kw-http-hist');
        hist.innerHTML = st.history.length
            ? st.history.map((h, i) => `<option value="${i}">${esc(h.at.toLocaleTimeString('pt-BR'))} · ${esc(h.status || '')} ${esc(h.label)}</option>`).join('')
            : '<option>Sem histórico</option>';
        hist.value = String(Math.max(0, st.history.indexOf(st.current)));
        const main = st.pane.querySelector('.kw-http-main');
        const r = st.current;
        if (!r) { renderEmpty(); return; }
        if (r.error) {
            main.innerHTML = `<div class="kw-http-summary"><span class="kw-http-status kw-http-s0">Erro</span><span class="kw-http-reqline">${esc(r.method)} ${esc(r.request_url)}</span></div><div class="kw-http-body"><pre>${esc(r.error)}</pre></div>`;
            return;
        }
        const cls = 'kw-http-s' + String(r.status)[0];
        const isHtml = /text\/html/i.test(r.content_type);
        const isImg = r.binary && /^image\//i.test(r.content_type);
        const views = [['body', 'Corpo'], ['headers', `Cabeçalhos (${r.headers.length})`], ['request', 'Requisição']];
        if (isHtml) views.splice(1, 0, ['page', 'Página']);
        if (!views.some(([v]) => v === st.view)) st.view = 'body';
        let content = '';
        if (st.view === 'headers') {
            content = `<table class="kw-http-hdrs">${r.headers.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`;
        } else if (st.view === 'request') {
            content = `<pre>${esc(r.method)} ${esc(r.request_url)}\n${r.request_headers.map(([k, v]) => esc(k) + ': ' + esc(v)).join('\n')}${r.request_body ? '\n\n' + esc(r.request_body) : ''}</pre>`;
        } else if (st.view === 'page') {
            content = '<iframe sandbox="" referrerpolicy="no-referrer"></iframe>';
        } else if (isImg) {
            content = `<img alt="" src="data:${esc(r.content_type.split(';')[0])};base64,${r.body}">`;
        } else if (r.binary) {
            content = `<div class="kw-http-empty">Resposta binária (${esc(r.content_type || 'sem tipo')}, ${size(r.size)}).</div>`;
        } else if (r.json !== null && r.json !== undefined) {
            content = `<pre>${highlightJson(JSON.stringify(r.json, null, 2))}</pre>`;
        } else {
            content = `<pre>${esc(r.body) || '<span class="kw-http-meta">(corpo vazio)</span>'}</pre>`;
        }
        main.innerHTML = `
            <div class="kw-http-summary">
                <span class="kw-http-status ${cls}">${esc(r.status)}</span>
                <span class="kw-http-meta">${r.time_ms} ms · ${size(r.size)}${r.redirects ? ` · ${r.redirects} redirecionamento${r.redirects === 1 ? '' : 's'}` : ''}${r.truncated ? ' · corpo cortado em 5 MB' : ''}${r.ip ? ' · ' + esc(r.ip) : ''}</span>
                <span class="kw-http-reqline">${esc(r.method)} ${esc(r.url)}</span>
            </div>
            <div class="kw-http-tabs">${views.map(([v, l]) => `<button type="button" data-view="${v}" class="${v === st.view ? 'active' : ''}">${l}</button>`).join('')}<button type="button" class="kw-http-copy" title="Copiar">📋</button></div>
            <div class="kw-http-body">${content}</div>`;
        if (st.view === 'page') {
            // no scripts, no same-origin: only a look at the markup
            main.querySelector('iframe').srcdoc = r.body;
        }
    }

    // --- layout, shared with the other side panes (live preview) ---
    function layout(show) {
        const ed = editorEl();
        st.pane.classList.toggle('hidden', !show);
        st.btn.classList.toggle('kw-http-on', show);
        if (show) ed.style.right = window.innerWidth <= 768 ? '0' : '50%';
        else if (!window.mdPreviewActive && !document.querySelector('.kw-side-pane:not(.hidden)')) ed.style.right = '0';
        const editor = KodeWeb.editor();
        if (editor) editor.resize();
    }

    function sync() {
        build();
        if (!st.pane) return;
        const tab = KodeWeb.activeTab();
        const ok = !!(tab && isHttp(tab.name));
        st.btn.classList.toggle('hidden', !ok);
        if (st.tab && st.tab.session && st.onChange) st.tab.session.off('change', st.onChange);
        st.tab = ok ? tab : null;
        if (ok) {
            st.onChange = () => { clearTimeout(st.timer); st.timer = setTimeout(decorate, 300); };
            tab.session.on('change', st.onChange);
            loadEnvs(tab.path);
        }
        decorate();
        layout(ok && st.wanted);
    }

    KodeWeb.on('tab', sync);
    KodeWeb.on('open', sync);
    KodeWeb.on('saved', (t) => {
        // saving the env file next to an open .http file: read it again
        if (t && /http-client(\.private)?\.env\.json$/i.test(t.path || '')) st.envDir = null;
    });
    window.addEventListener('resize', () => { if (st.tab && st.wanted) layout(true); });

    KodeWeb.addCommand({ id: 'http_client.send', title: 'Cliente HTTP: enviar a requisição do cursor', key: { win: 'Ctrl-Alt-R', mac: 'Command-Alt-R' }, run: () => send() });
    KodeWeb.addCommand({ id: 'http_client.toggle', title: 'Cliente HTTP: mostrar ou esconder as respostas', run: () => { st.wanted = !st.wanted; sync(); } });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'timeout', label: 'Tempo limite (segundos)', type: 'number', min: 1, max: 300 },
        { key: 'follow', label: 'Seguir redirecionamentos', type: 'checkbox', help: 'Desligado, a resposta mostra o 301/302 e o Location.' },
        { key: 'verify_ssl', label: 'Conferir o certificado HTTPS', type: 'checkbox', help: 'Desligue para certificados locais ou autoassinados.' }
    ], DEFAULTS));
})();
