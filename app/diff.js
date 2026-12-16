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
