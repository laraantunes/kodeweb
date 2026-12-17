// Caixa de ferramentas: text transforms on the selection (or the whole document) through the
// command palette, inserts (UUID, timestamp, date) and a tab with JWT, hashes, regex and timestamps.
(function () {
    if (!window.KodeWeb) return;
    const P = 'toolbox';

    // --- helpers ---
    const utf8 = new TextEncoder();
    function b64encode(s) {
        let bin = '';
        utf8.encode(s).forEach(b => { bin += String.fromCharCode(b); });
        return btoa(bin);
    }
    function b64decode(s) {
        const clean = s.trim().replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
        const padded = clean + '='.repeat((4 - clean.length % 4) % 4);
        const bin = atob(padded);
        return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    }
    function slug(s) {
        return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
            .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    }
    const HTML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    function htmlUnescape(s) {
        const t = document.createElement('textarea');
        t.innerHTML = s;
        return t.value;
    }
    function lines(fn) {
        return (s) => {
            const nl = s.includes('\r\n') ? '\r\n' : '\n';
            const end = s.endsWith(nl);
            const out = fn((end ? s.slice(0, -nl.length) : s).split(nl)).join(nl);
            return end ? out + nl : out;
        };
    }
    function uuid() {
        if (crypto.randomUUID) return crypto.randomUUID();
        const b = crypto.getRandomValues(new Uint8Array(16));
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }
    function localIso(d) {
        const off = -d.getTimezoneOffset();
        const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`;
    }

    // MD5 (crypto.subtle has no MD5). Works on UTF-8 bytes.
    function md5(str) {
        const bytes = utf8.encode(str);
        const n = bytes.length;
        const words = new Uint32Array((((n + 8) >>> 6) + 1) * 16);
        for (let i = 0; i < n; i++) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
        words[n >> 2] |= 0x80 << ((n % 4) * 8);
        words[words.length - 2] = (n * 8) >>> 0;
        words[words.length - 1] = Math.floor(n / 0x20000000);
        const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
        const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
        let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
        for (let o = 0; o < words.length; o += 16) {
            let a = a0, b = b0, c = c0, d = d0;
            for (let i = 0; i < 64; i++) {
                let f, g;
                if (i < 16) { f = (b & c) | (~b & d); g = i; }
                else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
                else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
                else { f = c ^ (b | ~d); g = (7 * i) % 16; }
                const tmp = d;
                d = c;
                c = b;
                const x = (a + f + K[i] + words[o + g]) >>> 0;
                const s = S[(i >> 4) * 4 + (i % 4)];
                b = (b + ((x << s) | (x >>> (32 - s)))) >>> 0;
                a = tmp;
            }
            a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
        }
        return [a0, b0, c0, d0].map(v => Array.from({ length: 4 }, (_, i) => ((v >>> (i * 8)) & 0xff).toString(16).padStart(2, '0')).join('')).join('');
    }
    async function sha(alg, str) {
        const buf = await crypto.subtle.digest(alg, utf8.encode(str));
        return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
    }

    // --- commands on the editor ---
    function transform(title, fn) {
        const ed = KodeWeb.editor();
        const tab = KodeWeb.activeTab();
        if (!ed || !tab || !tab.session) return;
        try {
            if (ed.selection.isEmpty()) {
                KodeWeb.replaceText(tab.session, fn(tab.session.getValue()));
                return;
            }
            const ranges = (ed.selection.getAllRanges ? ed.selection.getAllRanges() : [ed.getSelectionRange()])
                .filter(r => !r.isEmpty())
                .sort((x, y) => y.start.row - x.start.row || y.start.column - x.start.column);
            const out = ranges.map(r => fn(tab.session.getTextRange(r)));
            ranges.forEach((r, i) => tab.session.replace(r, out[i]));
        } catch (err) {
            KodeWeb.toast(title + ': ' + (err && err.message ? err.message : 'não deu certo com esse texto.'), 'error');
        }
    }
    function insert(text) {
        const ed = KodeWeb.editor();
        if (!ed || !KodeWeb.activeTab()) return;
        ed.insert(text);
        ed.focus();
    }

    const T = [
        ['b64e', 'Base64: codificar', s => b64encode(s)],
        ['b64d', 'Base64: decodificar', s => b64decode(s)],
        ['urle', 'URL: codificar', s => encodeURIComponent(s)],
        ['urld', 'URL: decodificar', s => decodeURIComponent(s.replace(/\+/g, ' '))],
        ['jsonf', 'JSON: formatar', s => JSON.stringify(JSON.parse(s), null, 4)],
        ['jsonm', 'JSON: compactar', s => JSON.stringify(JSON.parse(s))],
        ['upper', 'Texto: MAIÚSCULAS', s => s.toUpperCase()],
        ['lower', 'Texto: minúsculas', s => s.toLowerCase()],
        ['slug', 'Texto: slug', s => slug(s)],
        ['sort', 'Linhas: ordenar', lines(a => a.slice().sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true })))],
        ['sortr', 'Linhas: ordenar ao contrário', lines(a => a.slice().sort((x, y) => y.localeCompare(x, 'pt-BR', { numeric: true })))],
        ['uniq', 'Linhas: tirar repetidas', lines(a => Array.from(new Set(a)))],
        ['rev', 'Linhas: inverter a ordem', lines(a => a.slice().reverse())],
        ['htmle', 'HTML: escapar', s => s.replace(/[&<>"']/g, c => HTML_ESC[c])],
        ['htmld', 'HTML: desfazer escape', s => htmlUnescape(s)]
    ];
    T.forEach(([id, title, fn]) => KodeWeb.addCommand({ id: 'toolbox.' + id, title: '🧰 ' + title, run: () => transform(title, fn) }));
    KodeWeb.addCommand({ id: 'toolbox.uuid', title: '🧰 Inserir UUID', run: () => insert(uuid()) });
    KodeWeb.addCommand({ id: 'toolbox.ts', title: '🧰 Inserir timestamp Unix', run: () => insert(String(Math.floor(Date.now() / 1000))) });
    KodeWeb.addCommand({ id: 'toolbox.iso', title: '🧰 Inserir data e hora (ISO 8601)', run: () => insert(localIso(new Date())) });

    // --- the tab ---
    function fmtDate(sec) {
        const d = new Date(sec * 1000);
        if (isNaN(d)) return '';
        return d.toLocaleString('pt-BR') + ' · ' + d.toISOString();
    }

    function jwt(card) {
        const input = card.querySelector('textarea');
        const out = card.querySelector('.kwtb-out');
        const err = card.querySelector('.kwtb-err');
        const run = () => {
            out.textContent = '';
            err.textContent = '';
            const token = input.value.trim().replace(/^Bearer\s+/i, '');
            if (!token) return;
            const parts = token.split('.');
            if (parts.length < 2) { err.textContent = 'Um JWT tem três partes separadas por ponto.'; return; }
            try {
                const header = JSON.parse(b64decode(parts[0]));
                const payload = JSON.parse(b64decode(parts[1]));
                let text = '// header\n' + JSON.stringify(header, null, 2) + '\n\n// payload\n' + JSON.stringify(payload, null, 2);
                const notes = [];
                ['iat', 'nbf', 'exp'].forEach(k => { if (typeof payload[k] === 'number') notes.push(`${k}: ${fmtDate(payload[k])}`); });
                if (typeof payload.exp === 'number') notes.push(payload.exp * 1000 < Date.now() ? '⚠️ Vencido.' : '✓ Ainda vale.');
                if (notes.length) text += '\n\n' + notes.join('\n');
                out.textContent = text;
            } catch (e) {
                err.textContent = 'Não consegui ler esse token: ' + e.message;
            }
        };
        input.addEventListener('input', run);
    }

    function hashes(card) {
        const input = card.querySelector('textarea');
        const grid = card.querySelector('.kwtb-hashes');
        let seq = 0;
        const run = async () => {
            const s = input.value;
            const my = ++seq;
            const rows = [['MD5', md5(s)]];
            for (const alg of ['SHA-1', 'SHA-256', 'SHA-512']) {
                try { rows.push([alg, await sha(alg, s)]); } catch (e) { rows.push([alg, '(precisa de HTTPS ou localhost)']); }
            }
            rows.push(['Base64', b64encode(s)]);
            if (my !== seq) return;
            grid.innerHTML = rows.map(([k, v]) => `<b>${k}</b><code title="Clique para copiar">${KodeWeb.escape(v)}</code>`).join('');
        };
        grid.addEventListener('click', (e) => {
            const c = e.target.closest('code');
            if (!c) return;
            navigator.clipboard.writeText(c.textContent).then(() => KodeWeb.toast('Copiado.', 'success'));
        });
        input.addEventListener('input', run);
        run();
    }

    function regex(card) {
        const pat = card.querySelector('.kwtb-pat');
        const flags = card.querySelector('.kwtb-flags');
        const text = card.querySelector('textarea');
        const out = card.querySelector('.kwtb-out');
        const err = card.querySelector('.kwtb-err');
        const info = card.querySelector('.kwtb-muted');
        const run = () => {
            err.textContent = '';
            out.innerHTML = '';
            info.textContent = '';
            if (!pat.value) return;
            let re;
            try {
                const f = flags.value.replace(/[^dgimsuyv]/g, '');
                re = new RegExp(pat.value, f.includes('g') ? f : f + 'g');
            } catch (e) {
                err.textContent = e.message;
                return;
            }
            const s = text.value;
            let html = '', last = 0, count = 0;
            const groups = [];
            let m;
            while ((m = re.exec(s)) && count < 1000) {
                if (m[0] === '') { re.lastIndex++; continue; }
                html += KodeWeb.escape(s.slice(last, m.index)) + '<mark>' + KodeWeb.escape(m[0]) + '</mark>';
                last = m.index + m[0].length;
                count++;
                if (groups.length < 20 && (m.length > 1 || m.groups)) {
                    const g = m.slice(1).map((v, i) => `$${i + 1}=${v === undefined ? '∅' : JSON.stringify(v)}`);
                    if (m.groups) Object.entries(m.groups).forEach(([k, v]) => g.push(`${k}=${JSON.stringify(v)}`));
                    groups.push(`#${count}: ${g.join('  ')}`);
                }
            }
            html += KodeWeb.escape(s.slice(last));
            out.innerHTML = html;
            info.textContent = count ? `${count} ocorrência${count === 1 ? '' : 's'}` + (groups.length ? '\n' + groups.join('\n') : '') : 'Nenhuma ocorrência.';
            info.style.whiteSpace = 'pre-wrap';
        };
        [pat, flags, text].forEach(x => x.addEventListener('input', run));
    }

    function timestamp(card) {
        const input = card.querySelector('input');
        const out = card.querySelector('.kwtb-out');
        const run = () => {
            const v = input.value.trim();
            let d;
            if (!v) d = new Date();
            else if (/^-?\d+(\.\d+)?$/.test(v)) {
                const n = parseFloat(v);
                d = new Date(Math.abs(n) >= 1e11 ? n : n * 1000); // milliseconds or seconds
            } else d = new Date(v);
            if (isNaN(d)) { out.textContent = 'Não reconheci essa data.'; return; }
            const diff = Math.round((d - Date.now()) / 1000);
            const rel = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
            const abs = Math.abs(diff);
            const relText = abs < 60 ? rel.format(diff, 'second') : abs < 3600 ? rel.format(Math.round(diff / 60), 'minute')
                : abs < 86400 ? rel.format(Math.round(diff / 3600), 'hour') : abs < 86400 * 45 ? rel.format(Math.round(diff / 86400), 'day')
                : abs < 86400 * 365 ? rel.format(Math.round(diff / 86400 / 30.44), 'month') : rel.format(Math.round(diff / 86400 / 365.25 * 10) / 10, 'year');
            out.textContent = [
                `Unix (s):   ${Math.floor(d / 1000)}`,
                `Unix (ms):  ${d.getTime()}`,
                `Local:      ${d.toLocaleString('pt-BR')}`,
                `ISO local:  ${localIso(d)}`,
                `ISO UTC:    ${d.toISOString()}`,
                `Relativo:   ${relText}`
            ].join('\n');
        };
        input.addEventListener('input', run);
        card.querySelector('button').addEventListener('click', () => { input.value = String(Math.floor(Date.now() / 1000)); run(); });
        run();
    }

    function renderTab(container) {
        container.innerHTML = `
            <div class="kw-ptab">
                <div class="kw-ptab-bar">
                    <span class="kw-ptab-title">🧰 Caixa de ferramentas</span>
                    <span class="kw-ptab-status">Os comandos de texto ficam na paleta (Ctrl+Shift+P), procure por 🧰.</span>
                </div>
                <div class="kw-ptab-body">
                    <div class="kwtb-grid">
                        <div class="kwtb-card" data-tool="jwt">
                            <h4>JWT</h4>
                            <textarea class="form-input" rows="3" placeholder="Cole o token (com ou sem Bearer)" spellcheck="false"></textarea>
                            <div class="kwtb-err"></div>
                            <pre class="kwtb-out"></pre>
                            <div class="kwtb-muted">Só lê o conteúdo; a assinatura não é conferida.</div>
                        </div>
                        <div class="kwtb-card" data-tool="hash">
                            <h4>Hashes</h4>
                            <textarea class="form-input" rows="3" placeholder="Texto" spellcheck="false"></textarea>
                            <div class="kwtb-hashes"></div>
                        </div>
                        <div class="kwtb-card" data-tool="regex">
                            <h4>Testar regex</h4>
                            <div class="kwtb-row">
                                <input type="text" class="form-input kwtb-pat" placeholder="Padrão, sem as barras" spellcheck="false">
                                <input type="text" class="form-input kwtb-flags" value="g" style="width: 60px; flex: none;" title="Flags: g i m s u y" spellcheck="false">
                            </div>
                            <textarea class="form-input" rows="4" placeholder="Texto de teste" spellcheck="false"></textarea>
                            <div class="kwtb-err"></div>
                            <pre class="kwtb-out"></pre>
                            <div class="kwtb-muted"></div>
                        </div>
                        <div class="kwtb-card" data-tool="time">
                            <h4>Timestamp e data</h4>
                            <div class="kwtb-row">
                                <input type="text" class="form-input" placeholder="1734400000, 1734400000000 ou 2026-12-17 10:00" spellcheck="false">
                                <button type="button" class="btn btn-sm">Agora</button>
                            </div>
                            <pre class="kwtb-out"></pre>
                        </div>
                    </div>
                </div>
            </div>`;
        jwt(container.querySelector('[data-tool=jwt]'));
        hashes(container.querySelector('[data-tool=hash]'));
        regex(container.querySelector('[data-tool=regex]'));
        timestamp(container.querySelector('[data-tool=time]'));
    }

    KodeWeb.addTab(P, { title: '🧰 Ferramentas', render: renderTab });
    KodeWeb.addButton('header', { icon: '🧰', label: 'Caixa de ferramentas', onClick: () => KodeWeb.openTab(P) });
    KodeWeb.addCommand({ id: 'toolbox.open', title: '🧰 Abrir a caixa de ferramentas (JWT, hashes, regex, timestamp)', run: () => KodeWeb.openTab(P) });

    // For the tests in the browser console.
    KodeWeb._toolbox = { md5, b64encode, b64decode, slug };
})();
