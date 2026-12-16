// SQL helpers: query history, result export (CSV / INSERT) and table/column autocomplete.

const SQL_HISTORY_KEY = 'kodeweb_sql_history';
const sqlLastResults = { sidebar: null, custom: null };
const sqlSchemaCache = {}; // "conn|db" -> { at, schema }

function readSqlHistory() {
    try { return JSON.parse(localStorage.getItem(SQL_HISTORY_KEY)) || []; } catch (e) { return []; }
}

function addSqlHistory(connId, db, sql) {
    if (!connId || !sql) return;
    let list = readSqlHistory().filter(h => !(h.conn === connId && h.sql === sql));
    list.unshift({ conn: connId, db: db || '', sql, at: Date.now() });
    if (list.length > 100) list = list.slice(0, 100);
    try { localStorage.setItem(SQL_HISTORY_KEY, JSON.stringify(list)); } catch (e) {}
}

function setLastResult(where, result) {
    sqlLastResults[where] = result;
    const ids = where === 'custom' ? ['db-custom-export-csv-btn', 'db-custom-export-sql-btn'] : ['sidebar-export-csv-btn'];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = result && result.rows.length ? '' : 'none';
    });
}

function openSqlHistoryMenu(e, where) {
    e.preventDefault();
    e.stopPropagation();
    const connId = where === 'custom'
        ? document.getElementById('db-explorer-connection-select').value
        : state.activeConnectionId;
    let menu = document.getElementById('sql-history-menu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'sql-history-menu';
        menu.className = 'tree-context-menu';
        menu.style.maxWidth = '460px';
        menu.style.maxHeight = '360px';
        menu.style.overflow = 'auto';
        document.body.appendChild(menu);
        document.addEventListener('click', (ev) => { if (!menu.contains(ev.target)) menu.classList.remove('active'); });
    }
    const items = readSqlHistory().filter(h => !connId || h.conn === connId).slice(0, 40);
    menu.innerHTML = '';
    if (!items.length) {
        menu.innerHTML = '<div style="padding: 10px 14px; color: var(--text-muted); font-size: 12px;">Nenhuma consulta executada nesta conexão ainda.</div>';
    }
    items.forEach(h => {
        const el = document.createElement('div');
        el.className = 'tree-context-menu-item';
        el.style.flexDirection = 'column';
        el.style.alignItems = 'flex-start';
        el.style.gap = '2px';
        const when = new Date(h.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        el.innerHTML = `<span style="font-family: var(--font-mono, monospace); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 420px;">${escapeHTML(h.sql.replace(/\s+/g, ' '))}</span>`
            + `<span style="font-size: 10px; color: var(--text-muted);">${escapeHTML(when)}${h.db ? ' · ' + escapeHTML(h.db) : ''}</span>`;
        el.title = h.sql;
        el.addEventListener('click', () => {
            menu.classList.remove('active');
            if (where === 'custom' && state.dbExplorer.customQueryEditor) {
                state.dbExplorer.customQueryEditor.setValue(h.sql, 1);
                state.dbExplorer.customQueryEditor.focus();
            } else {
                const ta = document.getElementById('sql-query');
                ta.value = h.sql;
                ta.focus();
            }
        });
        menu.appendChild(el);
    });
    if (items.length) {
        const clear = document.createElement('div');
        clear.className = 'tree-context-menu-item';
        clear.style.color = 'var(--text-muted)';
        clear.style.fontSize = '12px';
        clear.textContent = 'Limpar histórico desta conexão';
        clear.addEventListener('click', () => {
            menu.classList.remove('active');
            showConfirm('Apagar o histórico de consultas desta conexão?', () => {
                const rest = readSqlHistory().filter(h => connId && h.conn !== connId);
                localStorage.setItem(SQL_HISTORY_KEY, JSON.stringify(rest));
                showToast('Histórico apagado.', 'success');
            });
        });
        menu.appendChild(clear);
    }
    menu.classList.add('active');
    const r = e.currentTarget.getBoundingClientRect();
    const w = menu.offsetWidth || 300;
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    menu.style.top = (r.bottom + 4) + 'px';
}

function csvCell(v) {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",;\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function sqlLiteral(v) {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v))) return String(v);
    return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
}

function guessTableFromSql(sql) {
    const m = /\bfrom\s+([`"\[]?[\w.]+[`"\]]?)/i.exec(sql || '');
    return m ? m[1].replace(/[`"\[\]]/g, '') : 'tabela';
}

function downloadText(filename, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportLastResult(where, format) {
    const res = sqlLastResults[where];
    if (!res || !res.rows.length) {
        showToast('Execute uma consulta com resultado antes de exportar.', 'error');
        return;
    }
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    if (format === 'csv') {
        const lines = [res.columns.map(csvCell).join(',')];
        res.rows.forEach(r => lines.push(res.columns.map(c => csvCell(r[c])).join(',')));
        // BOM so Excel opens accents correctly.
        downloadText(`consulta-${stamp}.csv`, '﻿' + lines.join('\r\n') + '\r\n', 'text/csv;charset=utf-8');
        return;
    }
    const doExport = (table) => {
        if (!table) return;
        const q = (n) => '`' + String(n).replace(/`/g, '``') + '`';
        const cols = res.columns.map(q).join(', ');
        const out = res.rows.map(r => `INSERT INTO ${q(table)} (${cols}) VALUES (${res.columns.map(c => sqlLiteral(r[c])).join(', ')});`);
        downloadText(`${table.replace(/[^\w.-]/g, '_')}-${stamp}.sql`, out.join('\n') + '\n', 'application/sql;charset=utf-8');
    };
    showPrompt('Exportar como INSERT', 'Nome da tabela nos INSERTs', guessTableFromSql(res.sql), doExport);
}

// Ace completer: table names everywhere, columns of the tables named in the query (or all).
const sqlSchemaCompleter = {
    identifierRegexps: [/[a-zA-Z_0-9$¢-￿.]/],
    getCompletions: async function (editor, session, pos, prefix, callback) {
        const connId = document.getElementById('db-explorer-connection-select') ? document.getElementById('db-explorer-connection-select').value : '';
        if (!connId) return callback(null, []);
        const db = state.dbExplorer.selectedDb || '';
        const key = connId + '|' + db;
        let cached = sqlSchemaCache[key];
        if (!cached || Date.now() - cached.at > 5 * 60 * 1000) {
            try {
                const fd = new FormData();
                fd.append('action', 'db_schema');
                fd.append('connection_id', connId);
                fd.append('database', db);
                const resp = await fetch(getApiUrl('db_schema'), { method: 'POST', body: fd });
                const data = await resp.json();
                if (!data.success) return callback(null, []);
                cached = sqlSchemaCache[key] = { at: Date.now(), schema: data.schema || {} };
            } catch (e) {
                return callback(null, []);
            }
        }
        const schema = cached.schema;
        const text = session.getValue().toLowerCase();
        const list = [];
        // "alias.col" or "table.col": columns of that table.
        const line = session.getLine(pos.row).slice(0, pos.column);
        const dot = /([\w$]+)\.[\w$]*$/.exec(line);
        if (dot) {
            let table = dot[1];
            if (!schema[table]) {
                const alias = new RegExp('([\\w.$]+)\\s+(?:as\\s+)?' + table.replace(/\$/g, '\\$') + '\\b', 'i').exec(session.getValue());
                if (alias && schema[alias[1]]) table = alias[1];
            }
            (schema[table] || []).forEach(c => list.push({ caption: c, value: c, meta: table, score: 1000 }));
            return callback(null, list);
        }
        Object.keys(schema).forEach(t => {
            list.push({ caption: t, value: t, meta: 'tabela', score: 900 });
            const used = text.includes(t.toLowerCase());
            schema[t].forEach(c => list.push({ caption: c, value: c, meta: t, score: used ? 950 : 100 }));
        });
        callback(null, list);
    }
};
