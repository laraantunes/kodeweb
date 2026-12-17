// Cores no CSS: a color bar under each color in the visible lines (an Ace dynamic marker)
// and a color picker (Alt+Shift+C) that replaces the color at the cursor.
(function () {
    if (!window.KodeWeb) return;
    const P = 'css_colors';
    const DEFAULTS = { extensions: 'css, scss, less, sass, html, htm, vue, svg, blade.php', style: 'bar' };
    const COLOR_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\([^()\n]*\)|var\(\s*(--[\w-]+)\s*(?:,[^()\n]*)?\)/g;
    const seen = new WeakSet();

    function applies(name) {
        const n = String(name || '').toLowerCase();
        return String(KodeWeb.settings(P, DEFAULTS).extensions || '').split(/[,\s]+/).filter(Boolean)
            .some(ext => n.endsWith('.' + ext.replace(/^\./, '').toLowerCase()));
    }

    function valid(c) {
        return typeof CSS !== 'undefined' && CSS.supports && CSS.supports('color', c);
    }

    // --name: value declarations of the file, refreshed when the text changes.
    function vars(session) {
        if (session.$kwColorVars && session.$kwColorVarsRev === session.$kwRev) return session.$kwColorVars;
        const map = {};
        const text = session.getValue();
        const re = /(--[\w-]+)\s*:\s*([^;}\n]+)/g;
        let m;
        while ((m = re.exec(text))) {
            const value = m[2].trim();
            map[m[1]] = { value, index: m.index + m[0].indexOf(value, m[1].length) };
        }
        session.$kwColorVars = map;
        session.$kwColorVarsRev = session.$kwRev;
        return map;
    }

    function resolve(session, token, depth) {
        const v = token.match(/^var\(\s*(--[\w-]+)/);
        if (!v) return valid(token) ? token : null;
        if ((depth || 0) > 4) return null;
        const def = vars(session)[v[1]];
        return def ? resolve(session, def.value, (depth || 0) + 1) : null;
    }

    function colorsInLine(session, row) {
        const line = session.getLine(row);
        if (line.length > 2000) return [];
        const out = [];
        COLOR_RE.lastIndex = 0;
        let m;
        while ((m = COLOR_RE.exec(line))) {
            const color = resolve(session, m[0]);
            if (color) out.push({ start: m.index, end: m.index + m[0].length, token: m[0], color });
        }
        return out;
    }

    function attach(session, name) {
        if (seen.has(session)) return;
        seen.add(session);
        session.$kwRev = 0;
        session.on('change', () => { session.$kwRev++; });
        session.$kwColorName = name;
        session.addDynamicMarker({
            update(html, markerLayer, sess, config) {
                if (!applies(sess.$kwColorName)) return;
                const bar = KodeWeb.settings(P, DEFAULTS).style !== 'box';
                for (let row = config.firstRow; row <= config.lastRow; row++) {
                    if (sess.isRowFolded && sess.isRowFolded(row)) continue;
                    colorsInLine(sess, row).forEach(c => {
                        const a = sess.documentToScreenPosition(row, c.start);
                        const b = sess.documentToScreenPosition(row, c.end);
                        if (a.row !== b.row) return; // wrapped across lines
                        const top = markerLayer.$getTop(a.row, config);
                        const left = markerLayer.$padding + a.column * config.characterWidth;
                        const width = (b.column - a.column) * config.characterWidth;
                        const css = bar
                            ? `top:${top + config.lineHeight - 3}px;left:${left}px;width:${width}px;height:3px;background:${c.color};border-radius:2px;position:absolute;`
                            : `top:${top + 2}px;left:${left}px;width:${width}px;height:${config.lineHeight - 4}px;box-shadow:inset 0 0 0 2px ${c.color};border-radius:3px;position:absolute;`;
                        if (Array.isArray(html)) html.push(`<div class="kw-color-mark" style="${css}"></div>`);
                        else markerLayer.elt('kw-color-mark', css);
                    });
                }
            }
        }, true);
    }

    function current() {
        const t = KodeWeb.activeTab();
        if (t && applies(t.name)) attach(t.session, t.name);
    }
    KodeWeb.on('open', current);
    KodeWeb.on('tab', current);
    KodeWeb.on('settings:' + P, () => { const ed = KodeWeb.editor(); if (ed) ed.renderer.updateFull(true); current(); });

    // #rrggbb (and alpha) of any CSS color, through the browser.
    const probe = document.createElement('canvas').getContext('2d');
    function toRgba(color) {
        probe.fillStyle = '#000';
        probe.fillStyle = color;
        const v = probe.fillStyle; // "#rrggbb" or "rgba(r, g, b, a)"
        if (v[0] === '#') return { hex: v, r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16), a: 1 };
        const m = v.match(/[\d.]+/g).map(Number);
        const hex = '#' + m.slice(0, 3).map(n => n.toString(16).padStart(2, '0')).join('');
        return { hex, r: m[0], g: m[1], b: m[2], a: m[3] === undefined ? 1 : m[3] };
    }

    function format(original, hex, alpha) {
        const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
        if (original[0] === '#') {
            const a = alpha < 1 ? Math.round(alpha * 255).toString(16).padStart(2, '0') : '';
            return (original === original.toUpperCase() ? hex.toUpperCase() : hex) + a;
        }
        if (/^rgb/i.test(original) || /^hsl|^hwb|^ok|^la|^lc/i.test(original)) {
            return alpha < 1 ? `rgba(${r}, ${g}, ${b}, ${alpha})` : `rgb(${r}, ${g}, ${b})`;
        }
        return hex;
    }

    function pick() {
        const ed = KodeWeb.editor();
        const tab = KodeWeb.activeTab();
        if (!ed || !tab) return;
        const pos = ed.getCursorPosition();
        const hit = colorsInLine(tab.session, pos.row).find(c => pos.column >= c.start && pos.column <= c.end);
        if (!hit) {
            KodeWeb.toast('Coloque o cursor sobre uma cor (#hex, rgb(), hsl() ou var(--cor)).', 'info');
            return;
        }
        let target = { row: pos.row, start: hit.start, end: hit.end, token: hit.token };
        const v = hit.token.match(/^var\(\s*(--[\w-]+)/);
        if (v) {
            // A variable: change its declaration instead.
            const def = vars(tab.session)[v[1]];
            if (!def || !valid(def.value)) {
                KodeWeb.toast('Essa variável não tem uma cor simples neste arquivo.', 'info');
                return;
            }
            const p = tab.session.getDocument().indexToPosition(def.index, 0);
            if (tab.session.getLine(p.row).substr(p.column, def.value.length) !== def.value) return;
            target = { row: p.row, start: p.column, end: p.column + def.value.length, token: def.value };
        }
        const rgba = toRgba(target.token);
        const input = document.createElement('input');
        input.type = 'color';
        input.value = rgba.hex;
        const xy = ed.renderer.textToScreenCoordinates(pos.row, pos.column);
        input.style.cssText = `position:fixed;left:${xy.pageX}px;top:${xy.pageY + 18}px;width:1px;height:1px;opacity:0;border:0;padding:0;`;
        document.body.appendChild(input);
        const Range = ace.require('ace/range').Range;
        const apply = () => {
            const text = format(target.token, input.value, rgba.a);
            tab.session.replace(new Range(target.row, target.start, target.row, target.end), text);
            target.end = target.start + text.length;
            target.token = text;
        };
        input.addEventListener('input', apply);
        input.addEventListener('change', () => { apply(); input.remove(); ed.focus(); });
        input.addEventListener('blur', () => setTimeout(() => input.remove(), 300));
        input.click();
    }

    KodeWeb.addCommand({ id: 'css_colors.pick', title: 'Cores no CSS: escolher cor', key: { win: 'Alt-Shift-C', mac: 'Option-Shift-C' }, run: pick });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'extensions', label: 'Tipos de arquivo', type: 'text', help: 'Extensões separadas por vírgula.' },
        { key: 'style', label: 'Como mostrar a cor', type: 'select', options: [['bar', 'Faixa embaixo do texto'], ['box', 'Contorno em volta do texto']] }
    ], DEFAULTS));
})();
