// Line diff helpers: compare the editor with the disk, Git side-by-side diffs and hunk patches.

// Splits text into lines keeping a "\r" of CRLF files at the end of each line (patches need it).
function diffSplitLines(text) {
    if (text === '') return { lines: [], eofNewline: true };
    const eofNewline = text.endsWith('\n');
    const lines = text.split('\n');
    if (eofNewline) lines.pop();
    return { lines, eofNewline };
}

// Edit script between two line arrays: [' ', line] | ['-', line] | ['+', line].
function lineDiffOps(a, b) {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length - 1, endB = b.length - 1;
    while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
    const midA = a.slice(start, endA + 1);
    const midB = b.slice(start, endB + 1);
    const ops = [];
    for (let i = 0; i < start; i++) ops.push([' ', a[i]]);
    if (midA.length * midB.length <= 4000000) {
        const n = midA.length, m = midB.length;
        const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
            }
        }
        let i = 0, j = 0;
        while (i < n && j < m) {
            if (midA[i] === midB[j]) { ops.push([' ', midA[i]]); i++; j++; }
            else if (lcs[i + 1][j] >= lcs[i][j + 1]) { ops.push(['-', midA[i]]); i++; }
            else { ops.push(['+', midB[j]]); j++; }
        }
        while (i < n) ops.push(['-', midA[i++]]);
        while (j < m) ops.push(['+', midB[j++]]);
    } else {
        // Too big to align line by line: the changed block as removed + added.
        midA.forEach(l => ops.push(['-', l]));
        midB.forEach(l => ops.push(['+', l]));
    }
    for (let i = endA + 1; i < a.length; i++) ops.push([' ', a[i]]);
    return ops;
}

// Hunks with `ctx` lines of context. Each line: { op, text, oldNo, newNo }.
function diffHunks(oldText, newText, ctx = 3) {
    const A = diffSplitLines(oldText);
    const B = diffSplitLines(newText);
    const ops = lineDiffOps(A.lines, B.lines);
    const rows = [];
    let oldNo = 1, newNo = 1;
    ops.forEach(([op, text]) => {
        rows.push({ op, text, oldNo: op === '+' ? null : oldNo, newNo: op === '-' ? null : newNo });
        if (op !== '+') oldNo++;
        if (op !== '-') newNo++;
    });
    const hunks = [];
    let k = 0;
    while (k < rows.length) {
        while (k < rows.length && rows[k].op === ' ') k++;
        if (k >= rows.length) break;
        const hStart = Math.max(0, k - ctx);
        let hEnd = k;
        while (true) {
            while (hEnd < rows.length && rows[hEnd].op !== ' ') hEnd++;
            let next = hEnd;
            while (next < rows.length && rows[next].op === ' ' && next - hEnd < ctx * 2) next++;
            if (next < rows.length && rows[next].op !== ' ') { hEnd = next; continue; }
            hEnd = Math.min(rows.length, hEnd + ctx);
            break;
        }
        const lines = rows.slice(hStart, hEnd);
        // Position of the hunk in each file (for an empty side, git uses the line before: 0).
        const firstOld = lines.find(l => l.oldNo !== null);
        const firstNew = lines.find(l => l.newNo !== null);
        const oldCount = lines.filter(l => l.op !== '+').length;
        const newCount = lines.filter(l => l.op !== '-').length;
        hunks.push({
            oldStart: oldCount ? firstOld.oldNo : Math.max(0, (rows[hStart - 1] && rows[hStart - 1].oldNo) || (hStart === 0 ? 0 : A.lines.length)),
            oldCount,
            newStart: newCount ? firstNew.newNo : Math.max(0, (rows[hStart - 1] && rows[hStart - 1].newNo) || 0),
            newCount,
            lines
        });
        k = hEnd;
    }
    return { hunks, oldLen: A.lines.length, newLen: B.lines.length, oldEofNewline: A.eofNewline, newEofNewline: B.eofNewline };
}

// Patch with one hunk, for "git apply --cached".
function hunkPatch(file, diff, hunk) {
    const out = [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`,
        `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`];
    hunk.lines.forEach(l => {
        out.push(l.op + l.text);
        const lastOld = l.oldNo === diff.oldLen && l.op !== '+';
        const lastNew = l.newNo === diff.newLen && l.op !== '-';
        if ((l.op === '-' && lastOld && !diff.oldEofNewline) ||
            (l.op === '+' && lastNew && !diff.newEofNewline) ||
            (l.op === ' ' && lastOld && !diff.oldEofNewline)) {
            out.push('\\ No newline at end of file');
        }
    });
    return out.join('\n') + '\n';
}

// Unified diff text (like `git diff`), used by "Comparar" in the save conflict dialog.
function unifiedLineDiff(oldText, newText, oldName, newName) {
    const d = diffHunks(oldText.replace(/\r\n/g, '\n'), newText.replace(/\r\n/g, '\n'));
    if (!d.hunks.length) return '';
    const out = [`--- ${oldName}`, `+++ ${newName}`];
    d.hunks.forEach(h => {
        out.push(`@@ -${h.oldStart},${h.oldCount} +${h.newStart},${h.newCount} @@`);
        h.lines.forEach(l => out.push(l.op + l.text));
    });
    return out.join('\n');
}

// Opens text as a read-only diff tab (same look as the Git diffs).
function openDiffTab(title, text, mode) {
    const path = `diff_${Date.now()}`;
    const session = ace.createEditSession(text, mode || getAceMode('diff'));
    session.setUndoManager(new ace.UndoManager());
    state.openTabs[path] = { path, name: title, session, isImage: false, isPdf: false, isDirty: false, isLocal: true, isSpecial: true, readOnly: true };
    createTabUI(path, title);
    activateTab(path);
}

// --- Compare any two files or open tabs side-by-side ---

function isTextTab(tab) {
    return !!(tab && tab.session && !tab.isImage && !tab.isPdf && !tab.isVirtual);
}

function getComparableOpenTabs() {
    if (typeof orderedTabPaths !== 'function') return [];
    return orderedTabPaths()
        .map(p => state.openTabs[p])
        .filter(isTextTab);
}

async function readCompareSource(target) {
    // Prefer open tab session so unsaved edits and untitled tabs are compared accurately.
    const tab = state.openTabs && state.openTabs[target.path];
    if (isTextTab(tab)) {
        const suffix = tab.isDirty ? ' (modificado)' : '';
        return {
            path: tab.path,
            name: (tab.name || target.name || target.path) + suffix,
            text: tab.session.getValue(),
        };
    }

    const formData = new FormData();
    if (target.path.startsWith('ftp://')) {
        const parts = target.path.replace('ftp://', '').split('/');
        const connId = parts.shift();
        const ftpPath = '/' + parts.join('/');
        formData.append('action', 'ftp_file_read');
        formData.append('connection_id', connId);
        formData.append('path', ftpPath);
    } else {
        formData.append('action', 'file_read');
        formData.append('path', target.path);
    }

    const response = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
    const data = await response.json();
    if (!data.success) throw new Error(data.message || 'Falha ao ler arquivo.');

    return {
        path: target.path,
        name: target.name || target.path.split(/[\\/]/).pop(),
        text: data.content || '',
    };
}

function selectForCompare(path, name) {
    state.compareTarget = {
        path,
        name: name || path.split(/[\\/]/).pop(),
    };
    showToast(`Selecionado para comparar: ${state.compareTarget.name}. Agora escolha outro arquivo ou aba.`, 'info');
}

async function compareTargets(leftTarget, rightTarget) {
    if (!leftTarget || !rightTarget) return;
    if (leftTarget.path === rightTarget.path) {
        showToast('Selecione dois arquivos ou abas diferentes para comparar.', 'info');
        return;
    }
    try {
        const [left, right] = await Promise.all([
            readCompareSource(leftTarget),
            readCompareSource(rightTarget),
        ]);
        openCompareModal(left, right, false);
    } catch (err) {
        showToast('Erro ao comparar: ' + err.message, 'error');
    }
}

function openCompareModal(left, right, showFull = false) {
    let modal = document.getElementById('modal-compare-diff');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal-overlay git-diff-modal';
        modal.id = 'modal-compare-diff';
        modal.innerHTML = `<div class="modal-content">
            <div class="git-diff-head">
                <h3 id="compare-diff-title"></h3>
                <span id="compare-diff-sub" style="font-size:12px;color:var(--text-muted);"></span>
                <button class="btn btn-sm" id="compare-swap-btn" title="Inverter esquerda e direita">⇄ Inverter</button>
                <button class="btn btn-sm" id="compare-mode-btn"></button>
                <button class="btn btn-sm" id="compare-unified-btn">Ver unificado</button>
                <button class="btn btn-sm" onclick="closeModal('modal-compare-diff')">Fechar</button>
            </div>
            <div class="git-diff-body" id="compare-diff-body"></div>
        </div>`;
        document.body.appendChild(modal);
        modal.addEventListener('click', (e) => { if (e.target === modal) closeModal('modal-compare-diff'); });
    }

    const normLeft = (left.text || '').replace(/\r\n/g, '\n');
    const normRight = (right.text || '').replace(/\r\n/g, '\n');
    const diff = diffHunks(normLeft, normRight, showFull ? 1000000 : 3);

    let added = 0;
    let removed = 0;
    diff.hunks.forEach(h => h.lines.forEach(l => {
        if (l.op === '+') added++;
        else if (l.op === '-') removed++;
    }));

    document.getElementById('compare-diff-title').textContent = `${left.name}  ×  ${right.name}`;
    const stats = diff.hunks.length ? `+${added} / -${removed} linhas` : 'Sem diferenças';
    document.getElementById('compare-diff-sub').textContent = `${left.path}  →  ${right.path}  (${stats})`;

    document.getElementById('compare-swap-btn').onclick = () => openCompareModal(right, left, showFull);
    const modeBtn = document.getElementById('compare-mode-btn');
    modeBtn.textContent = showFull ? 'Só diferenças' : 'Arquivo inteiro';
    modeBtn.onclick = () => openCompareModal(left, right, !showFull);

    document.getElementById('compare-unified-btn').onclick = () => {
        const u = unifiedLineDiff(normLeft, normRight, left.name, right.name);
        closeModal('modal-compare-diff');
        if (!u) {
            showToast('Os arquivos são idênticos.', 'info');
            return;
        }
        openDiffTab(`[Diff] ${left.name} × ${right.name}`, u);
    };

    const body = document.getElementById('compare-diff-body');
    body.innerHTML = '';
    modal.classList.add('active');

    if (!diff.hunks.length) {
        body.innerHTML = '<div style="padding:24px;color:var(--text-muted);text-align:center;">Os arquivos são idênticos.</div>';
        return;
    }

    diff.hunks.forEach((h) => {
        const head = document.createElement('div');
        head.className = 'git-hunk-head';
        head.innerHTML = `<span>@@ -${h.oldStart},${h.oldCount} +${h.newStart},${h.newCount} @@</span>`;
        body.appendChild(head);

        const table = document.createElement('table');
        table.className = 'git-sbs';
        const lines = h.lines;
        let i = 0;
        const addRow = (l, r) => {
            const tr = document.createElement('tr');
            const cell = (cls, text) => {
                const td = document.createElement('td');
                td.className = cls;
                td.textContent = text;
                tr.appendChild(td);
            };
            cell('ln', l ? l.oldNo : '');
            cell(l ? (l.op === '-' ? 'del' : '') : 'empty', l ? l.text.replace(/\r$/, '') : '');
            cell('sep', '');
            cell('ln', r ? r.newNo : '');
            cell(r ? (r.op === '+' ? 'add' : '') : 'empty', r ? r.text.replace(/\r$/, '') : '');
            table.appendChild(tr);
        };
        while (i < lines.length) {
            if (lines[i].op === ' ') { addRow(lines[i], lines[i]); i++; continue; }
            const dels = [], adds = [];
            while (i < lines.length && lines[i].op === '-') dels.push(lines[i++]);
            while (i < lines.length && lines[i].op === '+') adds.push(lines[i++]);
            for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
                addRow(dels[k] || null, adds[k] || null);
            }
        }
        body.appendChild(table);
    });
}

function openCompareWithTabPicker(basePath) {
    const baseTab = state.openTabs[basePath];
    if (!isTextTab(baseTab)) return;
    const others = getComparableOpenTabs().filter(t => t.path !== basePath);
    if (!others.length) {
        showToast('Abra outra aba de texto para comparar.', 'info');
        return;
    }
    if (others.length === 1) {
        compareTargets({ path: baseTab.path, name: baseTab.name }, { path: others[0].path, name: others[0].name });
        return;
    }

    let modal = document.getElementById('modal-compare-picker');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.id = 'modal-compare-picker';
        modal.innerHTML = `<div class="modal-content" style="max-width:460px;">
            <div class="modal-header">
                <h3 id="compare-picker-title">Comparar com outra aba</h3>
                <button class="modal-close" onclick="closeModal('modal-compare-picker')">&times;</button>
            </div>
            <div class="modal-body" id="compare-picker-list" style="display:flex;flex-direction:column;gap:6px;max-height:55vh;overflow-y:auto;"></div>
            <div class="modal-footer">
                <button class="btn" onclick="closeModal('modal-compare-picker')">Cancelar</button>
            </div>
        </div>`;
        document.body.appendChild(modal);
        modal.addEventListener('click', (e) => { if (e.target === modal) closeModal('modal-compare-picker'); });
    }

    document.getElementById('compare-picker-title').textContent = `Comparar "${baseTab.name}" com...`;
    const list = document.getElementById('compare-picker-list');
    list.innerHTML = '';
    others.forEach(t => {
        const btn = document.createElement('button');
        btn.className = 'btn';
        btn.style.cssText = 'text-align:left;display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:8px 12px;';
        btn.innerHTML = `<strong>${escapeHTML(t.name)}${t.isDirty ? ' •' : ''}</strong><span style="font-size:11px;color:var(--text-muted);">${escapeHTML(t.path)}</span>`;
        btn.onclick = () => {
            closeModal('modal-compare-picker');
            compareTargets({ path: baseTab.path, name: baseTab.name }, { path: t.path, name: t.name });
        };
        list.appendChild(btn);
    });
    modal.classList.add('active');
}
