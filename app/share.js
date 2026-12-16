// Opens what was shared with the installed app (Android "Compartilhar"): the service worker
// keeps the files/text in a cache and redirects here with ?shared=N.
async function handleSharedItems() {
    const params = new URLSearchParams(window.location.search);
    if (params.has('share_error')) {
        showToast('Não foi possível receber o que foi compartilhado.', 'error');
    }
    if (!params.has('shared') && !params.has('shared_text')) {
        if (params.has('share_error')) history.replaceState(null, '', './');
        return;
    }
    history.replaceState(null, '', './');
    if (!('caches' in window)) return;
    const cache = await caches.open('kodeweb-shared-cache');
    const count = parseInt(params.get('shared') || '0', 10) || 0;
    let opened = 0;
    for (let i = 0; i < count; i++) {
        const req = new Request('./__shared/' + i);
        const res = await cache.match(req);
        if (!res) continue;
        const blob = await res.blob();
        const name = decodeURIComponent(res.headers.get('X-File-Name') || ('compartilhado-' + i));
        const type = res.headers.get('Content-Type') || blob.type || '';
        try {
            const isImage = type.startsWith('image/') && !type.includes('svg');
            const isPdf = type === 'application/pdf' || /\.pdf$/i.test(name);
            let content;
            if (isImage || isPdf) {
                content = await new Promise((resolve, reject) => {
                    const r = new FileReader();
                    r.onload = () => resolve(r.result);
                    r.onerror = reject;
                    r.readAsDataURL(blob);
                });
            } else {
                content = await blob.text();
            }
            openLocalFile({ name, type }, content, null, null, true);
            opened++;
        } catch (err) {
            showToast('Erro ao abrir ' + name + ': ' + err.message, 'error');
        }
        await cache.delete(req);
    }
    if (params.has('shared_text')) {
        const req = new Request('./__shared/text');
        const res = await cache.match(req);
        if (res) {
            const text = await res.text();
            openNewBlankFile();
            const tab = state.openTabs[state.activeTabPath];
            if (tab && tab.session) {
                tab.session.setValue(text);
                tab.isDirty = true;
                updateTabUI(tab.path);
            }
            opened++;
            await cache.delete(req);
        }
    }
    if (opened) {
        showToast(opened === 1 ? 'Conteúdo compartilhado aberto em uma aba nova. Salve com Ctrl+S para escolher onde guardar.' : `${opened} itens compartilhados abertos em abas novas.`, 'success');
        if (typeof setMobileView === 'function' && isMobileLayout()) setMobileView('editor');
    }
}

// "Abrir na IDE" from KodeWeb Explorer: ./#open=<absolute path>&line=N
// (in the hash, so the path never reaches server logs).
async function handleOpenFromHash() {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const abs = hash.get('open');
    if (!abs) return;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    const fd = new FormData();
    fd.append('action', 'file_locate');
    fd.append('abs_path', abs);
    try {
        const res = await fetch(getApiUrl('file_locate'), { method: 'POST', body: fd });
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'Erro');
        const line = parseInt(hash.get('line') || '0', 10);
        if (line > 0 && typeof openSearchResult === 'function') await openSearchResult(data.path, data.name, line, 0);
        else await openFile(data.path, data.name);
        if (typeof setMobileView === 'function' && isMobileLayout()) setMobileView('editor');
    } catch (err) {
        showToast('Não foi possível abrir o arquivo: ' + err.message, 'error');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    // After the saved tabs, so the shared/opened ones end up active.
    setTimeout(handleSharedItems, 600);
    setTimeout(handleOpenFromHash, 650);
});
// Already-open IDE tab: the Explorer reuses it and only the hash changes
window.addEventListener('hashchange', handleOpenFromHash);
