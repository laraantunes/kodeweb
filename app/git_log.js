// Git history: commit list with a lane graph, branch/tag labels, search, "load more",
// and per-commit details (full message, changed files, side-by-side diff of each file).

const GIT_LOG_PAGE = 60;
const GIT_LANE_W = 14;      // px between lanes
const GIT_ROW_H = 44;       // px, height of a commit row (the graph cell is drawn for it)
const GIT_MAX_LANES = 12;   // wider graphs are clipped, the list stays readable
const GIT_LANE_COLORS = ['#bd00ff', '#00c2ff', '#00ff88', '#ffb020', '#ff4f9a', '#7c8cff', '#3ee0c8', '#ff7a45'];

const gitLog = {
    repo: '',
    commits: [],
    lanes: [],        // lane state after the last loaded commit (continues across pages)
    maxLanes: 1,
    hasMore: false,
    loading: false,
    seq: 0,
    head: null,
    expanded: null,
    searchTimer: null,
};

function gitLaneColor(i) {
    i %= GIT_LANE_COLORS.length;
    return `var(--lane-${i + 1}, ${GIT_LANE_COLORS[i]})`; // the light theme has darker lanes
}

function gitRelativeTime(ts) {
    const now = Date.now() / 1000;
    const diff = Math.max(0, now - ts);
    if (diff < 60) return 'agora';
    if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
    const d = new Date(ts * 1000);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    const days = Math.round((today - day) / 86400000);
    if (days === 0) return `há ${Math.floor(diff / 3600)} h`;
    if (days === 1) return 'ontem';
    if (days < 7) return `há ${days} dias`;
    const sameYear = d.getFullYear() === today.getFullYear();
    return d.toLocaleDateString('pt-BR', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

function gitFullDate(ts) {
    return new Date(ts * 1000).toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' });
}

// "HEAD -> main", "origin/main", "tag: v1.0" -> labels. origin/HEAD is noise.
function gitRefLabels(refs) {
    const out = [];
    refs.forEach(r => {
        if (!r) return;
        if (r.startsWith('HEAD -> ')) {
            out.push({ kind: 'head', text: r.slice(8) });
        } else if (r === 'HEAD') {
            out.push({ kind: 'head', text: 'HEAD' });
        } else if (r.startsWith('tag: ')) {
            out.push({ kind: 'tag', text: r.slice(5) });
        } else if (/\/HEAD$/.test(r)) {
            // skip
        } else if (r.includes('/')) {
            out.push({ kind: 'remote', text: r });
        } else {
            out.push({ kind: 'branch', text: r });
        }
    });
    return out;
}

// Lane layout: each lane holds the hash it is waiting for. Lanes never move sideways,
// so a lane that just passes through a row is a straight vertical line.
function gitLayoutCommit(c) {
    const lanes = gitLog.lanes;
    const before = lanes.slice();
    let col = lanes.indexOf(c.hash);
    if (col === -1) {
        col = lanes.indexOf(null);
        if (col === -1) { col = lanes.length; lanes.push(null); }
    }
    // Other lanes waiting for this same commit end here (branches that forked from it).
    const merging = [];
    lanes.forEach((h, i) => { if (h === c.hash && i !== col) { merging.push(i); lanes[i] = null; } });

    lanes[col] = c.parents[0] || null;
    const parentCols = [];
    c.parents.slice(1).forEach(p => {
        let pc = lanes.indexOf(p);
        if (pc === -1) {
            pc = lanes.indexOf(null);
            if (pc === -1 || pc === col) { pc = lanes.length; lanes.push(null); }
            lanes[pc] = p;
        }
        parentCols.push(pc);
    });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const after = lanes.slice();
    gitLog.maxLanes = Math.max(gitLog.maxLanes, before.length, after.length, col + 1);
    return { col, before, after, merging, parentCols, hadLane: before[col] === c.hash };
}

function gitSvgEl(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
}

function gitLaneX(i) {
    return 11 + i * GIT_LANE_W;
}

// One row of the graph: lines from the top edge, through the node, to the bottom edge.
function gitGraphSvg(c, g, isHead) {
    const width = gitLaneX(Math.max(g.before.length, g.after.length, g.col + 1) - 1) + 11;
    const svg = gitSvgEl('svg', { width, height: GIT_ROW_H, class: 'git-graph-svg', 'aria-hidden': 'true' });
    const mid = GIT_ROW_H / 2;
    const line = (x1, y1, x2, y2, color) => {
        const d = x1 === x2
            ? `M${x1} ${y1} L${x2} ${y2}`
            : `M${x1} ${y1} C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
        svg.appendChild(gitSvgEl('path', { d, stroke: color, 'stroke-width': 2, fill: 'none' }));
    };
    // Lanes that only pass through.
    g.before.forEach((h, i) => {
        if (h === null || h === c.hash) return;
        if (g.after[i] === h) line(gitLaneX(i), 0, gitLaneX(i), GIT_ROW_H, gitLaneColor(i));
    });
    // Into the node: its own lane and any lanes that end here.
    if (g.hadLane) line(gitLaneX(g.col), 0, gitLaneX(g.col), mid, gitLaneColor(g.col));
    g.merging.forEach(i => line(gitLaneX(i), 0, gitLaneX(g.col), mid, gitLaneColor(i)));
    // Out of the node: first parent straight down, other parents to their lanes.
    if (c.parents.length) line(gitLaneX(g.col), mid, gitLaneX(g.col), GIT_ROW_H, gitLaneColor(g.col));
    g.parentCols.forEach(pc => line(gitLaneX(g.col), mid, gitLaneX(pc), GIT_ROW_H, gitLaneColor(pc)));

    const color = gitLaneColor(g.col);
    const x = gitLaneX(g.col);
    if (isHead) {
        svg.appendChild(gitSvgEl('circle', { cx: x, cy: mid, r: 6.5, fill: 'var(--bg-primary)', stroke: color, 'stroke-width': 2 }));
        svg.appendChild(gitSvgEl('circle', { cx: x, cy: mid, r: 3, fill: color }));
    } else if (c.parents.length > 1) {
        svg.appendChild(gitSvgEl('circle', { cx: x, cy: mid, r: 4, fill: 'var(--bg-primary)', stroke: color, 'stroke-width': 2 }));
    } else {
        svg.appendChild(gitSvgEl('circle', { cx: x, cy: mid, r: 4.5, fill: color }));
    }
    return svg;
}

// Vertical lines that keep the graph going next to an opened commit's details.
function gitGraphContinuation(lanes) {
    const width = gitLaneX(Math.max(lanes.length, 1) - 1) + 11;
    const svg = gitSvgEl('svg', { width, height: 10, preserveAspectRatio: 'none', viewBox: `0 0 ${width} 10`, class: 'git-graph-cont', 'aria-hidden': 'true' });
    lanes.forEach((h, i) => {
        if (h === null) return;
        svg.appendChild(gitSvgEl('path', { d: `M${gitLaneX(i)} 0 L${gitLaneX(i)} 10`, stroke: gitLaneColor(i), 'stroke-width': 2, fill: 'none', 'vector-effect': 'non-scaling-stroke' }));
    });
    return svg;
}

function resetGitLog() {
    gitLog.seq++;
    gitLog.repo = '';
    gitLog.commits = [];
    gitLog.lanes = [];
    gitLog.maxLanes = 1;
    gitLog.hasMore = false;
    gitLog.expanded = null;
    const list = document.getElementById('git-log-list');
    if (list) list.innerHTML = '';
}

async function loadGitLog(repo, append = false) {
    const list = document.getElementById('git-log-list');
    if (!list || !repo) return;
    if (!append || repo !== gitLog.repo) {
        const keepOpen = repo === gitLog.repo ? gitLog.expanded : null;
        resetGitLog();
        gitLog.repo = repo;
        gitLog.expanded = keepOpen;
        list.innerHTML = '<div class="git-log-empty">Carregando histórico…</div>';
    }
    if (gitLog.loading && append) return;
    gitLog.loading = true;
    const seq = gitLog.seq;
    const search = document.getElementById('git-log-search').value.trim();
    const all = document.getElementById('git-log-scope').value === 'all';
    let data;
    try {
        data = await gitPost('git_log', {
            repo, limit: GIT_LOG_PAGE, skip: gitLog.commits.length, all: all ? '1' : '0', search,
        });
    } catch (err) {
        if (seq === gitLog.seq) list.innerHTML = `<div class="git-log-empty">${escapeHTML(err.message)}</div>`;
        gitLog.loading = false;
        return;
    }
    gitLog.loading = false;
    if (seq !== gitLog.seq) return; // another repo/search started meanwhile
    gitLog.head = data.head;
    gitLog.hasMore = data.has_more;
    renderGitLogPage(data.commits, append, search !== '');
}

function renderGitLogPage(commits, append, filtered) {
    const list = document.getElementById('git-log-list');
    if (!append) list.innerHTML = '';
    list.querySelector('.git-log-more')?.remove();

    if (!append && !commits.length) {
        list.innerHTML = `<div class="git-log-empty">${filtered ? 'Nenhum commit com esse texto na mensagem.' : 'Este repositório ainda não tem commits.'}</div>`;
        return;
    }
    const frag = document.createDocumentFragment();
    commits.forEach(c => {
        gitLog.commits.push(c);
        // A search result list skips commits: lines between them would be meaningless.
        const g = filtered
            ? { col: 0, before: [], after: [], merging: [], parentCols: [], hadLane: false }
            : gitLayoutCommit(c);
        frag.appendChild(gitCommitRow(c, g, filtered));
    });
    list.appendChild(frag);
    list.style.setProperty('--git-graph-w', `${gitLaneX(Math.min(gitLog.maxLanes, GIT_MAX_LANES) - 1) + 11}px`);

    if (gitLog.hasMore) {
        const more = document.createElement('button');
        more.className = 'btn btn-sm git-log-more';
        more.textContent = 'Carregar mais commits';
        more.onclick = () => { more.disabled = true; more.textContent = 'Carregando…'; loadGitLog(gitLog.repo, true); };
        list.appendChild(more);
    }
    if (gitLog.expanded) {
        const row = list.querySelector(`.git-commit[data-hash="${gitLog.expanded}"]`);
        if (row && !row.nextElementSibling?.classList.contains('git-commit-details')) toggleGitCommit(row, true);
    }
}

function gitCommitRow(c, g, filtered) {
    const row = document.createElement('div');
    row.className = 'git-commit';
    row.dataset.hash = c.hash;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-expanded', 'false');
    row._lanesAfter = g.after;

    const graph = document.createElement('div');
    graph.className = 'git-graph-cell';
    if (filtered) {
        graph.classList.add('git-graph-flat');
    } else {
        graph.appendChild(gitGraphSvg(c, g, c.hash === gitLog.head));
    }
    row.appendChild(graph);

    const main = document.createElement('div');
    main.className = 'git-commit-main';
    const top = document.createElement('div');
    top.className = 'git-commit-top';
    gitRefLabels(c.refs).forEach(r => {
        const b = document.createElement('span');
        b.className = `git-ref git-ref-${r.kind}`;
        b.textContent = r.text;
        b.title = { head: 'Branch atual (HEAD)', branch: 'Branch local', remote: 'Branch remota', tag: 'Tag' }[r.kind];
        top.appendChild(b);
    });
    const subject = document.createElement('span');
    subject.className = 'git-commit-subject';
    subject.textContent = c.subject || '(sem mensagem)';
    subject.title = c.subject;
    top.appendChild(subject);
    main.appendChild(top);

    const meta = document.createElement('div');
    meta.className = 'git-commit-meta';
    const avatar = document.createElement('span');
    avatar.className = 'git-avatar';
    avatar.textContent = (c.author || '?').trim().charAt(0).toUpperCase();
    avatar.style.background = gitLaneColor([...(c.author || '')].reduce((a, ch) => a + ch.charCodeAt(0), 0));
    const who = document.createElement('span');
    who.textContent = c.author;
    const when = document.createElement('span');
    when.textContent = gitRelativeTime(c.time);
    when.title = gitFullDate(c.time);
    const hash = document.createElement('code');
    hash.textContent = c.short;
    if (c.parents.length > 1) {
        const merge = document.createElement('span');
        merge.className = 'git-merge-tag';
        merge.textContent = 'merge';
        meta.append(avatar, who, dot(), when, dot(), hash, merge);
    } else {
        meta.append(avatar, who, dot(), when, dot(), hash);
    }
    main.appendChild(meta);
    row.appendChild(main);

    row.addEventListener('click', () => toggleGitCommit(row));
    row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGitCommit(row); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const rows = [...document.querySelectorAll('#git-log-list .git-commit')];
            const next = rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
            if (next) next.focus();
        }
    });
    return row;

    function dot() {
        const s = document.createElement('span');
        s.className = 'git-dot';
        s.textContent = '·';
        return s;
    }
}

async function toggleGitCommit(row, forceOpen = false) {
    const open = row.nextElementSibling && row.nextElementSibling.classList.contains('git-commit-details');
    document.querySelectorAll('#git-log-list .git-commit-details').forEach(d => d.remove());
    document.querySelectorAll('#git-log-list .git-commit.open').forEach(r => { r.classList.remove('open'); r.setAttribute('aria-expanded', 'false'); });
    if (open && !forceOpen) { gitLog.expanded = null; return; }

    const hash = row.dataset.hash;
    gitLog.expanded = hash;
    row.classList.add('open');
    row.setAttribute('aria-expanded', 'true');
    const box = document.createElement('div');
    box.className = 'git-commit-details';
    const graph = document.createElement('div');
    graph.className = 'git-graph-cell';
    if (!row.querySelector('.git-graph-flat')) graph.appendChild(gitGraphContinuation(row._lanesAfter || []));
    const body = document.createElement('div');
    body.className = 'git-commit-body';
    body.innerHTML = '<div class="git-log-empty" style="padding:6px 0;">Carregando…</div>';
    box.append(graph, body);
    row.after(box);

    let d;
    try {
        d = await gitPost('git_commit_show', { repo: gitLog.repo, hash });
    } catch (err) {
        body.innerHTML = `<div class="git-log-empty">${escapeHTML(err.message)}</div>`;
        return;
    }
    if (gitLog.expanded !== hash || !box.isConnected) return;
    body.innerHTML = '';

    const lines = d.message.split('\n');
    const rest = lines.slice(1).join('\n').trim();
    if (rest) {
        const msg = document.createElement('pre');
        msg.className = 'git-commit-message';
        msg.textContent = rest;
        body.appendChild(msg);
    }

    const info = document.createElement('div');
    info.className = 'git-commit-info';
    const add = (label, value, title) => {
        const s = document.createElement('span');
        const b = document.createElement('b');
        b.textContent = label + ' ';
        s.appendChild(b);
        s.appendChild(document.createTextNode(value));
        if (title) s.title = title;
        info.appendChild(s);
    };
    add('Autor', d.author, d.email);
    add('Data', gitFullDate(d.time));
    if (d.committer && d.committer !== d.author) add('Commit por', d.committer);
    if (d.branches.length) add('Em', d.branches.slice(0, 6).join(', ') + (d.branches.length > 6 ? ` +${d.branches.length - 6}` : ''));
    if (d.parents.length > 1) add('Merge de', d.parents.map(p => p.slice(0, 7)).join(' + '));
    const copy = document.createElement('button');
    copy.className = 'btn btn-sm';
    copy.textContent = '📋 Copiar hash';
    copy.onclick = (e) => {
        e.stopPropagation();
        navigator.clipboard.writeText(d.hash).then(() => showToast('Hash copiado.', 'success'));
    };
    info.appendChild(copy);
    body.appendChild(info);

    const files = document.createElement('div');
    files.className = 'git-commit-files';
    const totalAdd = d.files.reduce((a, f) => a + (f.add || 0), 0);
    const totalDel = d.files.reduce((a, f) => a + (f.del || 0), 0);
    const head = document.createElement('div');
    head.className = 'git-commit-files-head';
    head.innerHTML = `<span>${d.files.length} arquivo${d.files.length === 1 ? '' : 's'} alterado${d.files.length === 1 ? '' : 's'}</span>`
        + `<span class="git-stat-add">+${totalAdd}</span><span class="git-stat-del">−${totalDel}</span>`
        + (d.parents.length > 1 ? '<span class="git-log-hint">comparado com o primeiro pai</span>' : '');
    files.appendChild(head);
    const STATUS = { A: ['Adicionado', 'A'], M: ['Modificado', 'M'], D: ['Removido', 'D'], R: ['Renomeado', 'R'], C: ['Copiado', 'C'], T: ['Tipo alterado', 'T'] };
    d.files.forEach(f => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'git-commit-file';
        const st = STATUS[f.status] || [f.status, f.status];
        const badge = document.createElement('span');
        badge.className = `git-file-status git-file-status-${st[1]}`;
        badge.textContent = st[1];
        badge.title = st[0];
        const path = document.createElement('span');
        path.className = 'git-file-path';
        const slash = f.file.lastIndexOf('/');
        const name = document.createElement('span');
        name.textContent = f.file.slice(slash + 1);
        path.appendChild(name);
        if (slash > 0) {
            const dir = document.createElement('span');
            dir.className = 'git-file-dir';
            dir.textContent = f.file.slice(0, slash);
            path.appendChild(dir);
        }
        if ((f.status === 'R' || f.status === 'C') && f.old_file && f.old_file !== f.file) {
            const from = document.createElement('span');
            from.className = 'git-file-dir';
            from.textContent = `← ${f.old_file}`;
            path.appendChild(from);
        }
        const stat = document.createElement('span');
        stat.className = 'git-file-stat';
        if (f.binary) {
            stat.textContent = 'binário';
        } else if (f.add !== null || f.del !== null) {
            stat.innerHTML = `<span class="git-stat-add">+${f.add || 0}</span> <span class="git-stat-del">−${f.del || 0}</span>`;
        }
        item.append(badge, path, stat);
        item.title = 'Ver as alterações deste arquivo no commit';
        item.onclick = (e) => { e.stopPropagation(); openGitCommitFileDiff(d, f); };
        files.appendChild(item);
    });
    if (!d.files.length) {
        const none = document.createElement('div');
        none.className = 'git-log-empty';
        none.textContent = 'Nenhum arquivo alterado neste commit.';
        files.appendChild(none);
    }
    body.appendChild(files);
}

async function openGitCommitFileDiff(commit, f) {
    let data;
    try {
        data = await gitPost('git_commit_file', { repo: gitLog.repo, hash: commit.hash, file: f.file, old_file: f.old_file || '' });
    } catch (err) {
        showToast(err.message, 'error');
        return;
    }
    const short = commit.hash.slice(0, 7);
    const subject = commit.message.split('\n')[0];
    showGitSideBySide({
        title: f.file,
        subtitle: `${short} · ${subject} — antes (esquerda) × depois (direita)`,
        oldText: data.old,
        newText: data.new,
        binary: data.binary,
        onUnified: () => {
            const text = unifiedLineDiff(data.old, data.new, `a/${f.old_file || f.file}`, `b/${f.file}`);
            const name = f.file.split('/').pop();
            openDiffTab(`[${short}] ${name}`, text || 'Sem diferenças de conteúdo.');
        },
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const search = document.getElementById('git-log-search');
    const scope = document.getElementById('git-log-scope');
    if (!search || !scope) return;
    try { scope.value = localStorage.getItem('kodeweb_git_log_scope') === 'all' ? 'all' : 'current'; } catch (e) {}
    scope.addEventListener('change', () => {
        try { localStorage.setItem('kodeweb_git_log_scope', scope.value); } catch (e) {}
        const repo = currentGitRepo();
        if (repo) loadGitLog(repo);
    });
    search.addEventListener('input', () => {
        clearTimeout(gitLog.searchTimer);
        gitLog.searchTimer = setTimeout(() => {
            const repo = currentGitRepo();
            if (repo) loadGitLog(repo);
        }, 350);
    });
    search.addEventListener('keydown', (e) => { if (e.key === 'Escape' && search.value) { search.value = ''; search.dispatchEvent(new Event('input')); } });
});
