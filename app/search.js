// Content search in the left panel (Ctrl+Shift+F): text or regex across the workspace, with replace.
const contentSearch = { timer: null, seq: 0, lastFiles: [], flags: { case: false, word: false, regex: false } };

function switchLeftView(view) {
    document.querySelectorAll('.sidebar-view-tab').forEach(t => t.classList.toggle('active', t.dataset.view === view));
    document.getElementById('left-view-files').style.display = view === 'files' ? 'flex' : 'none';
    document.getElementById('left-view-search').style.display = view === 'search' ? 'flex' : 'none';
    if (view === 'search') {
        const input = document.getElementById('content-search-input');
        setTimeout(() => { input.focus(); input.select(); }, 50);
    }
}

function openContentSearch() {
    // Make sure the left panel is visible.
    const panel = document.getElementById('panel-left');
    const leftBtn = document.getElementById('toggle-left-btn');
    if (panel && panel.style.display === 'none' && leftBtn) leftBtn.click();
    // Start from the editor selection, when there is a short one.
    if (state.editor) {
        const sel = state.editor.getSelectedText();
        if (sel && sel.length < 200 && sel.indexOf('\n') === -1) {
            document.getElementById('content-search-input').value = sel;
        }
    }
    switchLeftView('search');
    scheduleContentSearch(0);
}

function scheduleContentSearch(delay = 350) {
    clearTimeout(contentSearch.timer);
    contentSearch.timer = setTimeout(runContentSearch, delay);
}

function contentSearchForm(action) {
    const fd = new FormData();
    fd.append('action', action);
    fd.append('query', document.getElementById('content-search-input').value);
    fd.append('case', contentSearch.flags.case ? '1' : '0');
    fd.append('word', contentSearch.flags.word ? '1' : '0');
    fd.append('regex', contentSearch.flags.regex ? '1' : '0');
    fd.append('include', document.getElementById('content-search-include').value);
    fd.append('exclude', document.getElementById('content-search-exclude').value);
    return fd;
}

async function runContentSearch() {
    const query = document.getElementById('content-search-input').value;
    const summary = document.getElementById('content-search-summary');
    const list = document.getElementById('content-search-results');
    const seq = ++contentSearch.seq;
    if (!query) {
        summary.textContent = '';
        list.innerHTML = '';
        contentSearch.lastFiles = [];
        return;
    }
    summary.textContent = 'Buscando…';
    try {
        const response = await fetch(getApiUrl('files_search'), { method: 'POST', body: contentSearchForm('files_search') });
        const data = await response.json();
        if (seq !== contentSearch.seq) return; // a newer search already started
        if (!data.success) throw new Error(data.message);
        renderContentSearch(data);
    } catch (err) {
        if (seq !== contentSearch.seq) return;
        summary.textContent = '';
        list.innerHTML = `<div style="color: var(--accent-error, #f87171); padding: 6px 2px;">${escapeHTML(err.message)}</div>`;
        contentSearch.lastFiles = [];
    }
}

function highlightRanges(text, ranges) {
    let out = '';
    let pos = 0;
    const chars = Array.from(text);
    ranges.forEach(([start, len]) => {
        if (start < pos) return;
        out += escapeHTML(chars.slice(pos, start).join(''));
        out += '<span class="cs-hit">' + escapeHTML(chars.slice(start, start + len).join('')) + '</span>';
        pos = start + len;
    });
    out += escapeHTML(chars.slice(pos).join(''));
    return out;
}

function renderContentSearch(data) {
    const summary = document.getElementById('content-search-summary');
    const list = document.getElementById('content-search-results');
    contentSearch.lastFiles = data.results.map(r => r.path);
    const secs = String(data.seconds).replace('.', ',');
    if (!data.results.length) {
        summary.textContent = `Nenhum resultado · ${secs} s`;
        list.innerHTML = '';
        return;
    }
    summary.textContent = `${data.match_count} resultado${data.match_count === 1 ? '' : 's'} em ${data.file_count} arquivo${data.file_count === 1 ? '' : 's'} · ${secs} s`
        + (data.truncated ? ' · lista cortada, refine a busca' : '');

    list.innerHTML = '';
    data.results.forEach(file => {
        const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
        const head = document.createElement('div');
        head.className = 'cs-file';
        head.title = file.path;
        head.innerHTML = `<span class="cs-file-name">${escapeHTML(file.name)}</span><span class="cs-file-dir">${escapeHTML(dir)}</span><span class="cs-file-count">${file.matches.length}</span>`;
        head.addEventListener('click', () => head.classList.toggle('collapsed'));
        const box = document.createElement('div');
        box.className = 'cs-matches';
        file.matches.forEach(m => {
            const row = document.createElement('div');
            row.className = 'cs-match';
            row.innerHTML = `<span class="cs-line">${m.line}</span><span class="cs-text">${highlightRanges(m.text.replace(/\t/g, '  '), m.ranges)}</span>`;
            row.addEventListener('click', () => openSearchResult(file.path, file.name, m.line, m.ranges[0] ? m.ranges[0][0] : 0));
            box.appendChild(row);
        });
        list.appendChild(head);
        list.appendChild(box);
    });
}

async function openSearchResult(path, name, line, column) {
    path = normalizeTabPath(path);
    await openFile(path, name);
    // openFile may still be loading the content; wait until the tab is active.
    for (let i = 0; i < 40 && state.activeTabPath !== path; i++) {
        await new Promise(r => setTimeout(r, 50));
    }
    if (state.editor && state.activeTabPath === path) {
        state.editor.gotoLine(line, column, false);
        state.editor.scrollToLine(line, true, false, () => {});
        state.editor.focus();
    }
}

async function replaceAllContentSearch() {
    const query = document.getElementById('content-search-input').value;
    const replacement = document.getElementById('content-replace-input').value;
    if (!query || !contentSearch.lastFiles.length) {
        showToast('Faça uma busca com resultados antes de substituir.', 'error');
        return;
    }
    const dirtyOpen = contentSearch.lastFiles.filter(p => state.openTabs[p] && state.openTabs[p].isDirty);
    if (dirtyOpen.length) {
        showToast('Salve ou descarte as alterações abertas destes arquivos antes: ' + dirtyOpen.join(', '), 'error');
        return;
    }
    const n = contentSearch.lastFiles.length;
    showConfirm(
        `Substituir "${query}" por "${replacement}" em ${n} arquivo${n === 1 ? '' : 's'}? Não é possível desfazer por aqui.`,
        async () => {
            const fd = contentSearchForm('files_replace');
            fd.append('replacement', replacement);
            fd.append('files', JSON.stringify(contentSearch.lastFiles));
            try {
                const response = await fetch(getApiUrl('files_replace'), { method: 'POST', body: fd });
                const data = await response.json();
                if (!data.success) throw new Error(data.message);
                showToast(`${data.count} ${data.count === 1 ? "substituição" : "substituições"} em ${data.files} arquivo${data.files === 1 ? '' : 's'}.`, 'success');
                // Open tabs of these files reload from disk (none of them had unsaved changes).
                for (const p of contentSearch.lastFiles) {
                    if (state.openTabs[p] && typeof reloadTabFromDisk === 'function') await reloadTabFromDisk(p);
                }
                runContentSearch();
            } catch (err) {
                showToast('Erro ao substituir: ' + err.message, 'error');
            }
        }
    );
}

document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('content-search-input');
    if (!input) return;
    input.addEventListener('input', () => scheduleContentSearch());
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); scheduleContentSearch(0); } });
    ['content-search-include', 'content-search-exclude'].forEach(id => {
        document.getElementById(id).addEventListener('input', () => scheduleContentSearch(500));
    });
    ['case', 'word', 'regex'].forEach(flag => {
        const btn = document.getElementById('cs-' + flag);
        btn.addEventListener('click', () => {
            contentSearch.flags[flag] = !contentSearch.flags[flag];
            btn.classList.toggle('active', contentSearch.flags[flag]);
            scheduleContentSearch(0);
        });
    });
    document.getElementById('cs-replace-all').addEventListener('click', replaceAllContentSearch);
});
