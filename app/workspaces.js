// app/workspaces.js - Workspaces list in Options > Ambiente: add, remove, rename and switch.
// Each workspace keeps its own open tabs and expanded folders (localStorage "kodeweb_ws_state").

let kwWorkspaces = [];

function kwWsKey(path) {
    let p = String(path || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (/^[A-Za-z]:$/.test(p)) p += '/';
    return /^[A-Za-z]:\//.test(p) ? p.toLowerCase() : p;
}

function kwWsTimeAgo(ts) {
    if (!ts) return 'nunca usado';
    const diff = Math.max(0, Date.now() / 1000 - ts);
    if (diff < 120) return 'agora';
    if (diff < 3600) return 'há ' + Math.round(diff / 60) + ' min';
    if (diff < 86400) return 'há ' + Math.round(diff / 3600) + ' h';
    const days = Math.round(diff / 86400);
    if (days === 1) return 'ontem';
    if (days < 30) return 'há ' + days + ' dias';
    return new Date(ts * 1000).toLocaleDateString('pt-BR');
}

function kwWsSetMsg(text, kind) {
    const el = document.getElementById('kw-ws-msg');
    if (!el) return;
    el.textContent = text;
    el.className = 'kw-ws-msg' + (kind ? ' kw-ws-msg-' + kind : '');
}

const KW_WS_ICON_FOLDER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const KW_WS_ICON_TRASH = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';
const KW_WS_ICON_EDIT = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
const KW_WS_ICON_LOCK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

function renderWorkspaces(list) {
    if (Array.isArray(list)) kwWorkspaces = list;
    const box = document.getElementById('kw-ws-list');
    if (!box) return;
    const count = document.getElementById('kw-ws-count');
    if (count) count.textContent = kwWorkspaces.length + (kwWorkspaces.length === 1 ? ' pasta' : ' pastas');
    if (!kwWorkspaces.length) {
        box.innerHTML = '<div class="kw-ws-empty">Nenhum workspace.</div>';
        return;
    }
    box.innerHTML = '';
    kwWorkspaces.forEach((w, i) => {
        const row = document.createElement('div');
        row.className = 'kw-ws-row' + (w.is_active ? ' is-active' : '') + (w.exists ? '' : ' is-missing');
        row.setAttribute('role', 'listitem');
        const badges = (w.is_active ? '<span class="kw-ws-badge kw-ws-badge-active">Ativo</span>' : '')
            + (w.is_default ? '<span class="kw-ws-badge">Padrão</span>' : '')
            + (w.exists ? '' : '<span class="kw-ws-badge kw-ws-badge-missing">Pasta não encontrada</span>');
        const lockedWhy = w.is_active ? 'É o workspace aberto agora: troque antes de remover' : 'A pasta padrão fica sempre na lista';
        row.innerHTML = `
            <span class="kw-ws-icon">${KW_WS_ICON_FOLDER}</span>
            <div class="kw-ws-info">
                <div class="kw-ws-name">${escapeHTML(w.name)}${badges}</div>
                <div class="kw-ws-path" title="${escapeHTML(w.path)}">${escapeHTML(w.path)}</div>
            </div>
            <div class="kw-ws-used">${w.is_active ? 'em uso' : kwWsTimeAgo(w.last_used)}</div>
            <button type="button" class="kw-ws-icon-btn" data-act="rename" aria-label="Renomear ${escapeHTML(w.name)}" title="Renomear">${KW_WS_ICON_EDIT}</button>
            ${w.is_active ? '' : `<button type="button" class="btn btn-sm kw-ws-use" data-act="use" ${w.exists ? '' : 'disabled'}>Usar</button>`}
            ${(w.is_active || w.is_default)
                ? `<span class="kw-ws-lock" title="${lockedWhy}" aria-label="${lockedWhy}">${KW_WS_ICON_LOCK}</span>`
                : `<button type="button" class="kw-ws-icon-btn kw-ws-remove" data-act="remove" aria-label="Remover ${escapeHTML(w.name)} da lista" title="Remover da lista">${KW_WS_ICON_TRASH}</button>`}
        `;
        row.querySelectorAll('[data-act]').forEach(btn => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.act;
                if (act === 'use') kwWsUse(kwWorkspaces[i]);
                else if (act === 'remove') kwWsAskRemove(kwWorkspaces[i]);
                else if (act === 'rename') kwWsRename(kwWorkspaces[i]);
            });
        });
        box.appendChild(row);
    });
}

async function kwWsCall(op, fields = {}) {
    const formData = new FormData();
    formData.append('action', 'workspaces');
    formData.append('op', op);
    Object.keys(fields).forEach(k => formData.append(k, fields[k]));
    const response = await fetch(getApiUrl('workspaces'), { method: 'POST', body: formData });
    const data = await response.json();
    if (!data.success) throw new Error(data.message || data.error || 'Erro ao atualizar os workspaces.');
    if (data.workspaces) renderWorkspaces(data.workspaces);
    return data;
}

async function kwWsAdd(event) {
    event.preventDefault();
    const nameInput = document.getElementById('kw-ws-name');
    const pathInput = document.getElementById('kw-ws-path');
    const path = pathInput.value.trim();
    if (!path) {
        kwWsSetMsg('Informe o caminho da pasta.', 'error');
        pathInput.focus();
        return;
    }
    try {
        await kwWsCall('add', { name: nameInput.value.trim(), path });
        const added = kwWorkspaces.find(w => kwWsKey(w.path) === kwWsKey(path)) || null;
        kwWsSetMsg('Pasta encontrada e adicionada' + (added ? ': “' + added.name + '”.' : '.'), 'ok');
        nameInput.value = '';
        pathInput.value = '';
    } catch (err) {
        kwWsSetMsg(err.message, 'error');
    }
}

function kwWsAskRemove(w) {
    showConfirm(`Remover “${w.name}” da lista de workspaces? A pasta e os arquivos continuam no disco.`, async () => {
        try {
            await kwWsCall('remove', { path: w.path });
            localStorage.removeItem('kodeweb_ws_state:' + kwWsKey(w.path));
            showToast(`“${w.name}” removido da lista.`, 'success');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

function kwWsRename(w) {
    showPrompt('Renomear workspace', 'Nome (em branco usa o nome da pasta)', w.custom_name || '', async (value) => {
        try {
            await kwWsCall('rename', { path: w.path, name: (value || '').trim() });
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

/** Saves the open tabs and folders of the current workspace and loads the ones of the next. */
function kwWsSwapState(fromRoot, toRoot) {
    window.__kwSwitchingWorkspace = true;
    const keys = ['kodeweb_tabs', 'kodeweb_expanded_folders'];
    const snapshot = {};
    keys.forEach(k => { snapshot[k] = localStorage.getItem(k); });
    try {
        localStorage.setItem('kodeweb_ws_state:' + kwWsKey(fromRoot), JSON.stringify(snapshot));
    } catch (e) {}
    let next = {};
    try { next = JSON.parse(localStorage.getItem('kodeweb_ws_state:' + kwWsKey(toRoot)) || '{}') || {}; } catch (e) {}
    keys.forEach(k => {
        if (typeof next[k] === 'string') localStorage.setItem(k, next[k]);
        else localStorage.removeItem(k);
    });
}

async function kwWsUse(w) {
    const dirty = Object.values(state.openTabs || {}).filter(t => t.isDirty && !t.isLocal && !t.isNew);
    if (dirty.length) {
        showToast(`Salve ou descarte as alterações antes de trocar de workspace (${dirty.map(t => t.name).slice(0, 3).join(', ')}${dirty.length > 3 ? '…' : ''}).`, 'error');
        return;
    }
    try {
        await kwWsCall('use', { path: w.path });
        kwWsSwapState(state.workspaceRoot, w.path);
        showToast(`Abrindo “${w.name}”. A IDE recarrega e reabre as abas desse workspace.`, 'success');
        setTimeout(() => window.location.reload(), 900);
    } catch (err) {
        window.__kwSwitchingWorkspace = false;
        showToast(err.message, 'error');
    }
}
