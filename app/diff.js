// Small line diff, used to compare the editor with the file on disk.
// Returns a unified diff (like `git diff`) with 3 lines of context.
function unifiedLineDiff(oldText, newText, oldName, newName) {
    const a = oldText.split(/\r\n|\n|\r/);
    const b = newText.split(/\r\n|\n|\r/);

    // Common prefix and suffix are equal lines; only the middle needs the LCS table.
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length - 1, endB = b.length - 1;
    while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }

    const midA = a.slice(start, endA + 1);
    const midB = b.slice(start, endB + 1);
    const ops = []; // [' ', line] | ['-', line] | ['+', line]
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
        // Too big to align line by line: show the changed block as removed + added.
        midA.forEach(l => ops.push(['-', l]));
        midB.forEach(l => ops.push(['+', l]));
    }
    for (let i = endA + 1; i < a.length; i++) ops.push([' ', a[i]]);

    if (!ops.some(op => op[0] !== ' ')) return '';

    // Group the changes into hunks with 3 lines of context.
    const ctx = 3;
    const out = [`--- ${oldName}`, `+++ ${newName}`];
    let k = 0, lineA = 1, lineB = 1;
    const posA = [], posB = [];
    ops.forEach(op => { posA.push(lineA); posB.push(lineB); if (op[0] !== '+') lineA++; if (op[0] !== '-') lineB++; });
    while (k < ops.length) {
        while (k < ops.length && ops[k][0] === ' ') k++;
        if (k >= ops.length) break;
        let hStart = Math.max(0, k - ctx);
        let hEnd = k;
        // Extend while the next change is within 2*ctx lines.
        while (true) {
            while (hEnd < ops.length && ops[hEnd][0] !== ' ') hEnd++;
            let next = hEnd;
            while (next < ops.length && ops[next][0] === ' ' && next - hEnd < ctx * 2) next++;
            if (next < ops.length && ops[next][0] !== ' ') { hEnd = next; continue; }
            hEnd = Math.min(ops.length, hEnd + ctx);
            break;
        }
        const slice = ops.slice(hStart, hEnd);
        const countA = slice.filter(o => o[0] !== '+').length;
        const countB = slice.filter(o => o[0] !== '-').length;
        out.push(`@@ -${posA[hStart]},${countA} +${posB[hStart]},${countB} @@`);
        slice.forEach(o => out.push(o[0] + o[1]));
        k = hEnd;
    }
    return out.join('\n');
}

// Opens text as a read-only diff tab (same look as the Git diffs).
function openDiffTab(title, text) {
    const path = `diff_${Date.now()}`;
    const session = ace.createEditSession(text, getAceMode('diff'));
    session.setUndoManager(new ace.UndoManager());
    state.openTabs[path] = { path, name: title, session, isImage: false, isPdf: false, isDirty: false, isLocal: true, isSpecial: true };
    createTabUI(path, title);
    activateTab(path);
}
