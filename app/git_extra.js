// Git extras: branches, stash, undo last commit, side-by-side diff with hunk staging, blame.

function currentGitRepo() {
    const sel = document.getElementById('git-repo-select');
    return sel ? sel.value : '';
}

async function gitPost(action, fields) {
    const fd = new FormData();
    fd.append('action', action);
    Object.entries(fields || {}).forEach(([k, v]) => fd.append(k, v));
    const res = await fetch(getApiUrl(action), { method: 'POST', body: fd });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Erro no Git.');
    return data;
}

async function gitDo(repo, gitAction, fields, okMessage) {
    try {
        const data = await gitPost('git_action', Object.assign({ repo, git_action: gitAction }, fields || {}));
        if (okMessage) showToast(okMessage, 'success');
        loadGitStatus(repo);
        return data;
    } catch (err) {
        showToast(err.message, 'error');
        return null;
    }
}

// --- Branch bar ---

async function loadGitBranches(repo) {
    const bar = document.getElementById('git-branch-bar');
    if (!repo) { bar.style.display = 'none'; return; }
    try {
        const data = await gitPost('git_branches', { repo });
        state.gitBranches = data;
        bar.style.display = 'flex';
        const sel = document.getElementById('git-branch-select');
        sel.innerHTML = '';
        const gl = document.createElement('optgroup');
        gl.label = 'Locais';
        data.local.forEach(b => {
            const o = document.createElement('option');
            o.value = 'L:' + b;
            o.textContent = b;
            if (b === data.current) o.selected = true;
            gl.appendChild(o);
        });
        sel.appendChild(gl);
        const remoteOnly = data.remote.filter(r => !data.local.includes(r.slice(r.indexOf('/') + 1)));
        if (remoteOnly.length) {
            const gr = document.createElement('optgroup');
            gr.label = 'Remotas';
            remoteOnly.forEach(b => {
                const o = document.createElement('option');
                o.value = 'R:' + b;
                o.textContent = b;
                gr.appendChild(o);
            });
            sel.appendChild(gr);
        }
        if (!data.current) {
            const o = document.createElement('option');
            o.value = '';
            o.textContent = '(HEAD solto)';
            o.selected = true;
            sel.insertBefore(o, sel.firstChild);
        }
        const undo = document.getElementById('git-undo-commit-btn');
        undo.disabled = !data.last_commit || data.last_commit_pushed;
        undo.title = !data.last_commit ? 'Sem commits'
            : data.last_commit_pushed ? 'O último commit já foi enviado (push): desfazer aqui reescreveria o histórico remoto.'
            : `Desfaz "${data.last_commit.subject}" e mantém as alterações no stage`;
        document.getElementById('git-stash-btn').textContent = `📦 Stash${data.stashes.length ? ' (' + data.stashes.length + ')' : ''} ▾`;
    } catch (err) {
        bar.style.display = 'none';
    }
}

function setupGitBranchBar() {
    const sel = document.getElementById('git-branch-select');
    if (!sel) return;
    sel.addEventListener('change', () => {
        const repo = currentGitRepo();
        const v = sel.value;
        if (!repo || !v) return;
        const remote = v.startsWith('R:');
        const branch = v.slice(2);
        const label = remote ? branch.slice(branch.indexOf('/') + 1) : branch;
        const doSwitch = () => gitDo(repo, 'checkout', { branch: remote ? label : branch, remote: remote ? '1' : '0' }, `Agora na branch ${label}.`)
            .then(r => { if (!r) loadGitBranches(repo); });
        const dirty = document.querySelectorAll('#git-unstaged-files .btn, #git-staged-files .btn').length > 0;
        if (dirty) {
            showConfirm(`Há alterações não commitadas. O Git leva para "${label}" as que não conflitam e recusa se alguma conflitar. Trocar mesmo assim?`, doSwitch);
            // Cancel keeps the old selection.
            setTimeout(() => loadGitBranches(repo), 0);
        } else {
            doSwitch();
        }
    });
    document.getElementById('git-new-branch-btn').addEventListener('click', () => {
        const repo = currentGitRepo();
        if (!repo) return;
        showPrompt('Nova branch', 'Nome da branch (sai da branch atual, com as alterações em andamento)', '', (name) => {
            if (name) gitDo(repo, 'create_branch', { branch: name.trim() }, `Branch ${name.trim()} criada.`);
        });
    });
    document.getElementById('git-undo-commit-btn').addEventListener('click', () => {
        const repo = currentGitRepo();
        const info = state.gitBranches && state.gitBranches.last_commit;
        if (!repo || !info) return;
        showConfirm(`Desfazer o commit ${info.hash} "${info.subject}"? As alterações dele voltam para o stage, nada é perdido.`, () => {
            gitDo(repo, 'undo_commit', {}, 'Commit desfeito. As alterações estão no stage.');
        });
    });
    document.getElementById('git-stash-btn').addEventListener('click', (e) => openGitStashMenu(e));
}

function openGitStashMenu(e) {
    e.preventDefault();
    e.stopPropagation();
    const repo = currentGitRepo();
    if (!repo) return;
    let menu = document.getElementById('git-stash-menu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'git-stash-menu';
        menu.className = 'tree-context-menu';
        menu.style.maxWidth = '420px';
        document.body.appendChild(menu);
        document.addEventListener('click', (ev) => { if (!menu.contains(ev.target)) menu.classList.remove('active'); });
    }
    menu.innerHTML = '';
    const add = (html, fn, muted) => {
        const el = document.createElement('div');
        el.className = 'tree-context-menu-item';
        el.innerHTML = html;
        if (muted) el.style.color = 'var(--text-muted)';
        if (fn) el.addEventListener('click', () => { menu.classList.remove('active'); fn(); });
        else el.style.pointerEvents = 'none';
        menu.appendChild(el);
        return el;
    };
    add('Guardar alterações agora…', () => {
        showPrompt('Guardar alterações (stash)', 'Descrição (opcional). Arquivos novos também são guardados.', '', (msg) => {
            gitDo(repo, 'stash', { message: msg || '' }, 'Alterações guardadas no stash.');
        });
    });
    const stashes = (state.gitBranches && state.gitBranches.stashes) || [];
    if (!stashes.length) add('Nenhum stash guardado.', null, true);
    stashes.forEach(s => {
        const row = document.createElement('div');
        row.className = 'tree-context-menu-item';
        row.style.justifyContent = 'space-between';
        row.style.gap = '12px';
        row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHTML(s.message)}">${escapeHTML(s.ref)} · ${escapeHTML(s.message)}</span>`;
        const btns = document.createElement('span');
        btns.style.display = 'flex';
        btns.style.gap = '4px';
        const apply = document.createElement('button');
        apply.className = 'btn btn-sm';
        apply.textContent = 'Aplicar';
        apply.title = 'Aplica e remove da lista (stash pop)';
        apply.onclick = (ev) => { ev.stopPropagation(); menu.classList.remove('active'); gitDo(repo, 'stash_pop', { ref: s.ref }, 'Stash aplicado.'); };
        const drop = document.createElement('button');
        drop.className = 'btn btn-sm';
        drop.textContent = 'Descartar';
        drop.onclick = (ev) => {
            ev.stopPropagation();
            menu.classList.remove('active');
            showConfirm(`Descartar ${s.ref} "${s.message}"? As alterações guardadas nele são perdidas.`, () => gitDo(repo, 'stash_drop', { ref: s.ref }, 'Stash descartado.'));
        };
        btns.appendChild(apply);
        btns.appendChild(drop);
        row.appendChild(btns);
        menu.appendChild(row);
    });
    menu.classList.add('active');
    const r = e.currentTarget.getBoundingClientRect();
    const w = menu.offsetWidth || 260;
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    menu.style.top = (r.bottom + 4) + 'px';
}

// --- Side-by-side diff with hunk staging ---

function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

// The diff modal is shared by the working-tree diff (with hunk staging) and the history (read-only).
function ensureGitDiffModal() {
    let modal = document.getElementById('modal-git-diff');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal-overlay git-diff-modal';
        modal.id = 'modal-git-diff';
        modal.innerHTML = `<div class="modal-content">
            <div class="git-diff-head">
                <h3 id="git-diff-title"></h3>
                <span id="git-diff-sub" style="font-size:12px;color:var(--text-muted);"></span>
                <button class="btn btn-sm" id="git-diff-unified-btn">Ver unificado</button>
                <button class="btn btn-sm" onclick="closeModal('modal-git-diff')">Fechar</button>
            </div>
            <div class="git-diff-body" id="git-diff-body"></div>
        </div>`;
        document.body.appendChild(modal);
        modal.addEventListener('click', (e) => { if (e.target === modal) closeModal('modal-git-diff'); });
    }
    return modal;
}

// Opens the modal and fills it with the hunks of old × new. hunkButton(diff, hunk) may return a
// button for the hunk header. Returns the diff, or null when there was nothing to draw.
function showGitSideBySide({ title, subtitle, oldText, newText, binary, onUnified, hunkButton }) {
    const modal = ensureGitDiffModal();
    document.getElementById('git-diff-title').textContent = title;
    document.getElementById('git-diff-sub').textContent = subtitle || '';
    const unifiedBtn = document.getElementById('git-diff-unified-btn');
    unifiedBtn.style.display = onUnified ? '' : 'none';
    unifiedBtn.onclick = onUnified ? () => { closeModal('modal-git-diff'); onUnified(); } : null;
    const body = document.getElementById('git-diff-body');
    body.innerHTML = '';
    modal.classList.add('active');

    if (binary) {
        body.innerHTML = '<div style="padding:20px;color:var(--text-muted);">Arquivo binário: não há diff de texto.</div>';
        return null;
    }
    const diff = diffHunks(oldText, newText);
    if (!diff.hunks.length) {
        body.innerHTML = '<div style="padding:20px;color:var(--text-muted);">Sem diferenças de conteúdo (pode ser só permissão ou fim de linha).</div>';
        return null;
    }
    renderSideBySideHunks(body, diff, hunkButton);
    return diff;
}

// Draws the hunks of a diff as a two-column table (also used by "Comparar arquivos").
// hunkButton(diff, hunk) may return a button for each hunk header.
function renderSideBySideHunks(body, diff, hunkButton) {
    diff.hunks.forEach((h) => {
        const head = document.createElement('div');
        head.className = 'git-hunk-head';
        head.innerHTML = `<span>@@ -${h.oldStart},${h.oldCount} +${h.newStart},${h.newCount} @@</span>`;
        const btn = hunkButton ? hunkButton(diff, h) : null;
        if (btn) head.appendChild(btn);
        body.appendChild(head);
        const table = document.createElement('table');
        table.className = 'git-sbs';
        // Pair each run of removed lines with the following run of added lines.
        const lines = h.lines;
        let i = 0;
        const addRow = (l, r) => {
            const tr = document.createElement('tr');
            const cell = (cls, text) => { const td = document.createElement('td'); td.className = cls; td.textContent = text; tr.appendChild(td); };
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
            for (let k = 0; k < Math.max(dels.length, adds.length); k++) addRow(dels[k] || null, adds[k] || null);
        }
        body.appendChild(table);
    });
}

async function openGitSideBySide(repo, file, staged) {
    let data;
    try {
        data = await gitPost('git_file_versions', { repo, file, staged: staged ? '1' : '0' });
    } catch (err) {
        showToast(err.message, 'error');
        return;
    }
    const canPartial = data.tracked; // a new file is staged whole
    const diff = showGitSideBySide({
        title: file,
        subtitle: staged ? 'No stage: último commit (esquerda) × stage (direita)' : 'Fora do stage: stage (esquerda) × arquivo (direita)',
        oldText: data.old,
        newText: data.new,
        binary: data.binary,
        onUnified: () => openGitDiff(repo, file),
        hunkButton: canPartial ? (d, h) => {
            const btn = document.createElement('button');
            btn.className = 'btn btn-sm' + (staged ? '' : ' btn-primary');
            btn.textContent = staged ? '➖ Tirar trecho do stage' : '➕ Adicionar trecho ao stage';
            btn.onclick = async () => {
                btn.disabled = true;
                const r = await gitDo(repo, 'apply_patch', { patch_b64: utf8ToBase64(hunkPatch(file, d, h)), reverse: staged ? '1' : '0' }, staged ? 'Trecho tirado do stage.' : 'Trecho adicionado ao stage.');
                if (r) openGitSideBySide(repo, file, staged);
                else btn.disabled = false;
            };
            return btn;
        } : null,
    });
    if (diff && !canPartial) {
        const note = document.createElement('div');
        note.style.cssText = 'padding:10px;color:var(--text-muted);font-family:inherit;';
        note.textContent = 'Arquivo novo: use o ➕ da lista para adicioná-lo inteiro ao stage.';
        document.getElementById('git-diff-body').appendChild(note);
    }
}

// --- Blame ---

async function openGitBlame(path) {
    try {
        const data = await gitPost('git_blame', { path });
        const width = Math.max(...data.lines.map(l => l.author.length), 6);
        const text = data.lines.map(l => {
            const when = l.time ? new Date(l.time * 1000).toLocaleDateString('pt-BR') : '';
            const who = l.hash === '0000000' ? 'Não commitado'.padEnd(width) : l.author.slice(0, width).padEnd(width);
            return `${l.hash}  ${who}  ${when.padEnd(10)} │ ${l.text}`;
        }).join('\n');
        const name = path.split(/[\\/]/).pop();
        openDiffTab(`[Blame] ${name}`, text, 'ace/mode/text');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

document.addEventListener('DOMContentLoaded', setupGitBranchBar);
