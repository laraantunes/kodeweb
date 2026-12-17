// Formatar documento: Prettier in the browser (loaded on first use) and the project's
// Pint / php-cs-fixer for PHP. Shift+Alt+F, the command palette, and optionally on save.
(function () {
    if (!window.KodeWeb) return;
    const P = 'formatter';
    const CDN = 'https://cdn.jsdelivr.net/npm/prettier@3.3.3/';
    const DEFAULTS = { on_save: false, on_save_php: false, project_config: true, print_width: 100, single_quote: false, semi: true };

    // extension -> [parser, plugin files]
    const PARSERS = {
        js: ['babel', ['babel', 'estree']], mjs: ['babel', ['babel', 'estree']], cjs: ['babel', ['babel', 'estree']], jsx: ['babel', ['babel', 'estree']],
        ts: ['typescript', ['typescript', 'estree']], tsx: ['typescript', ['typescript', 'estree']],
        json: ['json', ['babel', 'estree']], webmanifest: ['json', ['babel', 'estree']],
        css: ['css', ['postcss']], scss: ['scss', ['postcss']], less: ['less', ['postcss']],
        html: ['html', ['html', 'postcss', 'babel', 'estree']], htm: ['html', ['html', 'postcss', 'babel', 'estree']],
        vue: ['vue', ['html', 'postcss', 'babel', 'estree']],
        md: ['markdown', ['markdown']], markdown: ['markdown', ['markdown']],
        yml: ['yaml', ['yaml']], yaml: ['yaml', ['yaml']]
    };

    const loaded = {};
    function loadScript(src) {
        if (!loaded[src]) {
            loaded[src] = new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = src;
                s.onload = resolve;
                s.onerror = () => { delete loaded[src]; reject(new Error('Não foi possível baixar o Prettier (sem internet?).')); };
                document.head.appendChild(s);
            });
        }
        return loaded[src];
    }

    async function prettierFor(pluginNames) {
        await loadScript(CDN + 'standalone.js');
        await Promise.all(pluginNames.map(n => loadScript(CDN + 'plugins/' + n + '.js')));
        return { prettier: window.prettier, plugins: pluginNames.map(n => window.prettierPlugins[n]) };
    }

    const configCache = {};
    async function projectConfig(path) {
        const dir = path.replace(/[\\/][^\\/]*$/, '');
        if (!(dir in configCache)) {
            configCache[dir] = KodeWeb.api(P, 'prettier_config', { path }, { background: true }).then(r => r.config).catch(() => null);
        }
        return configCache[dir];
    }

    function canFormat(ext) {
        return !!PARSERS[ext] || ext === 'php';
    }

    /** Formatted text of a tab, or null when nothing changed. Throws on errors. */
    async function format(tab, text) {
        const s = KodeWeb.settings(P, DEFAULTS);
        if (tab.ext === 'php' && !/\.blade\.php$/i.test(tab.name)) {
            if (tab.isRemote || tab.isLocal || tab.isNew) throw new Error('PHP só é formatado em arquivos do workspace (usa o Pint do projeto).');
            const res = await KodeWeb.api(P, 'php', { path: tab.path, name: tab.name, content: text });
            return { text: res.content, tool: res.tool };
        }
        const def = PARSERS[tab.ext];
        if (!def) throw new Error('Não há formatador para arquivos .' + tab.ext + '.');
        const { prettier, plugins } = await prettierFor(def[1]);
        const session = tab.session;
        let options = {
            parser: def[0],
            plugins,
            printWidth: Number(s.print_width) || 80,
            tabWidth: session.getTabSize(),
            useTabs: !session.getUseSoftTabs(),
            singleQuote: !!s.single_quote,
            semi: s.semi !== false
        };
        let tool = 'Prettier';
        if (s.project_config && !tab.isRemote && !tab.isLocal && !tab.isNew) {
            const cfg = await projectConfig(tab.path);
            if (cfg) {
                options = Object.assign(options, cfg, { parser: def[0], plugins });
                tool = 'Prettier (.prettierrc do projeto)';
            }
        }
        const out = await prettier.format(text, options);
        return { text: out, tool };
    }

    async function formatActive() {
        const tab = KodeWeb.activeTab();
        if (!tab) {
            KodeWeb.toast('Abra um arquivo para formatar.', 'info');
            return;
        }
        if (!canFormat(tab.ext)) {
            KodeWeb.toast('Não há formatador para arquivos .' + tab.ext + '.', 'info');
            return;
        }
        const before = tab.session.getValue();
        try {
            const res = await format(tab, before);
            if (tab.session.getValue() !== before) return; // edited while formatting
            if (res.text === before) {
                KodeWeb.toast('Já estava formatado (' + res.tool + ').', 'info');
                return;
            }
            KodeWeb.replaceText(tab.session, res.text);
            KodeWeb.toast('Formatado com ' + res.tool + '.', 'success');
        } catch (err) {
            KodeWeb.toast('Não foi possível formatar: ' + cleanError(err), 'error');
        }
    }

    function cleanError(err) {
        // Prettier syntax errors carry a code frame; the first line is enough for a toast.
        return String(err && err.message || err).split('\n')[0];
    }

    KodeWeb.addCommand({
        id: 'formatter.format',
        title: 'Formatar documento',
        key: { win: 'Shift-Alt-F', mac: 'Shift-Option-F' },
        run: formatActive
    });

    KodeWeb.on('beforeSave', async (ctx) => {
        const s = KodeWeb.settings(P, DEFAULTS);
        const isPhp = ctx.ext === 'php' && !/\.blade\.php$/i.test(ctx.name);
        if (isPhp ? !s.on_save_php : !(s.on_save && PARSERS[ctx.ext])) return;
        if (isPhp && (ctx.isRemote || ctx.isLocal)) return;
        try {
            const res = await format({ path: ctx.path, name: ctx.name, ext: ctx.ext, session: ctx.tab.session, isRemote: ctx.isRemote, isLocal: ctx.isLocal }, ctx.text);
            ctx.text = res.text;
        } catch (err) {
            // A file that doesn't parse is still saved, as typed.
            KodeWeb.toast('Salvo sem formatar: ' + cleanError(err), 'error');
        }
    }, { order: 10 });

    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'on_save', label: 'Formatar JS, CSS, HTML, JSON, Markdown e YAML ao salvar', type: 'checkbox' },
        { key: 'on_save_php', label: 'Formatar PHP ao salvar (Pint ou php-cs-fixer do projeto)', type: 'checkbox' },
        { key: 'project_config', label: 'Usar o .prettierrc do projeto quando existir', type: 'checkbox' },
        { key: 'print_width', label: 'Largura da linha', type: 'number', min: 40, max: 240 },
        { key: 'single_quote', label: 'Aspas simples em JS', type: 'checkbox' },
        { key: 'semi', label: 'Ponto e vírgula no fim das linhas de JS', type: 'checkbox', help: 'Recuo (espaços ou tab e tamanho) segue o editor e o .editorconfig. O .prettierrc do projeto vence estas opções.' }
    ], DEFAULTS));
})();
