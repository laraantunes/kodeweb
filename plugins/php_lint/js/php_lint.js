// Erros ao salvar: php -l on the text of a .php file before it is written.
(function () {
    if (!window.KodeWeb) return;
    const P = 'php_lint';
    const DEFAULTS = { mode: 'ask', remote: true };
    const EXT = ['php', 'phtml', 'inc'];
    const MARK = 'kw-php-lint';

    function clearMark(session) {
        if (!session || !session[MARK]) return;
        session.removeMarker(session[MARK].marker);
        session.off('changeAnnotation', session[MARK].keep);
        const keep = (session.getAnnotations() || []).filter(a => !a[MARK]);
        session.setAnnotations(keep);
        session[MARK] = null;
    }

    function mark(session, res) {
        clearMark(session);
        const row = Math.max(0, (res.line || 1) - 1);
        const Range = ace.require('ace/range').Range;
        const marker = session.addMarker(new Range(row, 0, row, Infinity), 'kw-lint-line', 'fullLine');
        const ann = { row, column: 0, type: 'error', text: `php -l: ${res.message}`, [MARK]: true };
        session.setAnnotations((session.getAnnotations() || []).concat([ann]));
        // Ace's own syntax worker replaces the annotations: put ours back next to its.
        const keep = () => {
            const list = session.getAnnotations() || [];
            if (!list.some(a => a[MARK])) setTimeout(() => session[MARK] && session.setAnnotations((session.getAnnotations() || []).concat([ann])), 0);
        };
        session.on('changeAnnotation', keep);
        session[MARK] = { marker, keep };
        // The marks go away at the next edit of that line's area.
        const off = () => {
            clearMark(session);
            session.off('change', off);
        };
        session.on('change', off);
    }

    function goTo(line) {
        const ed = KodeWeb.editor();
        if (!ed) return;
        ed.gotoLine(line, 0, false);
        ed.scrollToLine(line, true, false, () => {});
    }

    async function lint(session, name) {
        return KodeWeb.api(P, 'lint', { content: session.getValue(), name }, { background: true });
    }

    KodeWeb.on('beforeSave', async (ctx) => {
        if (!EXT.includes(ctx.ext)) return;
        const s = KodeWeb.settings(P, DEFAULTS);
        if (s.mode === 'off') return;
        if (ctx.isRemote && !s.remote) return;
        // ctx.text already has the changes of earlier plugins (formatting): check that text.
        let res;
        try {
            res = await KodeWeb.api(P, 'lint', { content: ctx.text, name: ctx.name }, { background: true });
        } catch (err) {
            console.warn('php -l:', err.message);
            return; // never blocks the save because the check itself failed
        }
        const session = ctx.tab.session;
        if (res.ok) {
            clearMark(session);
            return;
        }
        mark(session, res);
        goTo(res.line);
        // A formatter earlier in the chain changed the text: it is put in the editor after
        // all plugins ran, which clears the marks, so mark again right after.
        if (ctx.text !== session.getValue()) setTimeout(() => mark(session, res), 0);
        const text = `Erro de sintaxe na linha ${res.line}: ${res.message}`;
        if (s.mode === 'block') {
            KodeWeb.toast(text + ' O arquivo não foi salvo.', 'error');
            ctx.cancel = true;
        } else if (s.mode === 'ask') {
            const go = await KodeWeb.confirm(text + '\n\nSalvar mesmo assim?');
            if (!go) ctx.cancel = true;
        } else {
            KodeWeb.toast(text, 'error');
        }
    }, { order: 20 });

    KodeWeb.addCommand({
        id: 'php_lint.check',
        title: 'Verificar sintaxe PHP (php -l)',
        run: async () => {
            const tab = KodeWeb.activeTab();
            if (!tab || !EXT.includes(tab.ext)) {
                KodeWeb.toast('Abra um arquivo .php para verificar.', 'info');
                return;
            }
            try {
                const res = await lint(tab.session, tab.name);
                if (res.ok) {
                    clearMark(tab.session);
                    KodeWeb.toast(`Sem erros de sintaxe (PHP ${res.php}).`, 'success');
                } else {
                    mark(tab.session, res);
                    goTo(res.line);
                    KodeWeb.toast(`Erro de sintaxe na linha ${res.line}: ${res.message}`, 'error');
                }
            } catch (err) {
                KodeWeb.toast(err.message, 'error');
            }
        }
    });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        {
            key: 'mode', label: 'Quando encontrar um erro de sintaxe ao salvar', type: 'select', options: [
                ['ask', 'Perguntar se salva mesmo assim'],
                ['mark', 'Salvar e marcar a linha'],
                ['block', 'Não salvar e marcar a linha'],
                ['off', 'Não verificar ao salvar (só pelo comando)']
            ]
        },
        { key: 'remote', label: 'Verificar também arquivos abertos pelo FTP', type: 'checkbox' }
    ], DEFAULTS));
})();
