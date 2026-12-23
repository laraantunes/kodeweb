(function () {
    if (!window.KodeWeb) return;

    const PLUGIN_ID = 'interactive_terminal';

    // Carregar xterm.js e fit addon dinamicamente (uma única vez)
    function ensureXtermLoaded() {
        if (window.Terminal && window.FitAddon) return Promise.resolve();
        if (window.__kwXtermPromise) return window.__kwXtermPromise;

        window.__kwXtermPromise = new Promise((resolve, reject) => {
            if (!document.querySelector('link[data-kw-xterm]')) {
                const css = document.createElement('link');
                css.rel = 'stylesheet';
                css.href = 'https://cdn.jsdelivr.net/npm/xterm@5.3.0/css/xterm.min.css';
                css.setAttribute('data-kw-xterm', '1');
                document.head.appendChild(css);
            }

            const loadFit = () => {
                if (window.FitAddon) return resolve();
                const fit = document.createElement('script');
                fit.src = 'https://cdn.jsdelivr.net/npm/xterm-addon-fit@0.8.0/lib/xterm-addon-fit.min.js';
                fit.onload = () => resolve();
                fit.onerror = () => reject(new Error('Falha ao carregar xterm-addon-fit.'));
                document.head.appendChild(fit);
            };

            if (window.Terminal) {
                loadFit();
                return;
            }
            const js = document.createElement('script');
            js.src = 'https://cdn.jsdelivr.net/npm/xterm@5.3.0/lib/xterm.min.js';
            js.onload = loadFit;
            js.onerror = () => reject(new Error('Falha ao carregar xterm.js.'));
            document.head.appendChild(js);
        });

        return window.__kwXtermPromise;
    }

    // Pré-carrega em background
    ensureXtermLoaded().catch(() => {});

    // Terminal colours for the interface theme. In the light one the 16 ANSI colours are darker, and
    // xterm adjusts any other colour a program picks for a dark background (minimumContrastRatio).
    const isLightTheme = () => !!(window.KodeWebTheme && KodeWebTheme.isLight());
    const xtermContrast = () => isLightTheme() ? 4.5 : 1;
    function xtermTheme() {
        if (!isLightTheme()) return { background: '#0d0f14', foreground: '#f8f8f2' };
        return {
            background: '#faf8fc', foreground: '#1f1730', cursor: '#8a00bd', cursorAccent: '#ffffff',
            selectionBackground: 'rgba(138, 0, 189, .2)',
            black: '#1f1730', red: '#b91c1c', green: '#15752f', yellow: '#8a5200',
            blue: '#1d5fc2', magenta: '#a21caf', cyan: '#0e7490', white: '#6b6279',
            brightBlack: '#6b6279', brightRed: '#dc2626', brightGreen: '#15803d', brightYellow: '#a65f00',
            brightBlue: '#2563eb', brightMagenta: '#be185d', brightCyan: '#0369a1', brightWhite: '#453c55'
        };
    }

    function getActiveDirPath() {
        try {
            const tab = typeof KodeWeb.activeTab === 'function' ? KodeWeb.activeTab() : null;
            if (tab && tab.path && !String(tab.path).startsWith('plugin_') && !String(tab.path).includes('://')) {
                const norm = String(tab.path).replace(/\\/g, '/');
                const idx = norm.lastIndexOf('/');
                return idx > 0 ? norm.slice(0, idx) : '';
            }
        } catch (e) {
            // ignore
        }
        return '';
    }

    function dirFromTreeItem(path, isDir) {
        if (!path) return '';
        const norm = String(path).replace(/\\/g, '/').replace(/\/+$/, '');
        if (isDir) return norm;
        const idx = norm.lastIndexOf('/');
        return idx > 0 ? norm.slice(0, idx) : '';
    }

    // port: the one api.php chose for this install (28422 unless another KodeWeb on this
    // computer already holds it). Over https the .htaccess proxy takes it in the path.
    function buildWsUrl(ticket, port) {
        port = parseInt(port, 10) || 28422;
        const host = window.location.hostname || '127.0.0.1';
        const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        let wsUrl = `${wsProtocol}://${host}:${port}`;
        if (window.location.protocol === 'https:') {
            let pathname = window.location.pathname.replace(/\/[^\/]*$/, '');
            if (pathname === '/') pathname = '';
            wsUrl = `${wsProtocol}://${window.location.host}${pathname}/ws-terminal` + (port === 28422 ? '' : `/${port}`);
        }
        return wsUrl + (wsUrl.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(ticket);
    }

    // Fábrica de abas independentes de terminal (Shell/SSH, Antigravity, Claude Code)
    function createTerminalTab(tabId, config) {
        let containerEl = null;
        let xtermEl = null;
        let statusEl = null;
        let cwdEl = null;
        let titleEl = null;

        let socket = null;
        let terminal = null;
        let fitAddon = null;
        let resizeObserver = null;
        let fitRaf = null;
        let isConnected = false;

        let currentPath = '';
        let currentSshConnId = null;

        function setStatus(text, colorVar) {
            if (!statusEl) return;
            statusEl.textContent = text;
            statusEl.style.color = colorVar || 'var(--text-muted)';
        }

        function sendResize() {
            if (!socket || !isConnected || !terminal) return;
            if (socket.readyState !== WebSocket.OPEN) return;
            try {
                socket.send(JSON.stringify({
                    type: 'resize',
                    cols: terminal.cols || 120,
                    rows: terminal.rows || 30
                }));
            } catch (e) {
                // ignore
            }
        }

        function scheduleFit() {
            if (fitRaf) cancelAnimationFrame(fitRaf);
            fitRaf = requestAnimationFrame(() => {
                fitRaf = null;
                if (!fitAddon || !containerEl || containerEl.classList.contains('hidden')) return;
                if (!xtermEl || xtermEl.clientWidth === 0 || xtermEl.clientHeight === 0) return;
                try {
                    fitAddon.fit();
                } catch (e) {
                    // ignore
                }
            });
        }

        // Follows the interface theme while the terminal is open
        document.addEventListener('kodeweb-theme', () => {
            if (containerEl) containerEl.style.background = xtermTheme().background;
            if (!terminal) return;
            terminal.options.theme = xtermTheme();
            terminal.options.minimumContrastRatio = xtermContrast();
        });

        async function initXterm() {
            if (terminal) return true;
            try {
                await ensureXtermLoaded();
            } catch (e) {
                setStatus('Erro ao carregar xterm (Pressione F5)', 'var(--accent-danger)');
                return false;
            }
            if (!xtermEl) return false;

            terminal = new window.Terminal({
                cursorBlink: true,
                theme: xtermTheme(),
                minimumContrastRatio: xtermContrast(),
                fontFamily: 'Consolas, "Cascadia Code", "Courier New", monospace',
                fontSize: 14
            });

            fitAddon = new window.FitAddon.FitAddon();
            terminal.loadAddon(fitAddon);
            terminal.open(xtermEl);
            fitAddon.fit();

            if (typeof ResizeObserver !== 'undefined') {
                resizeObserver = new ResizeObserver(scheduleFit);
                resizeObserver.observe(xtermEl);
            }
            window.addEventListener('resize', scheduleFit);

            terminal.onData((data) => {
                if (socket && isConnected && socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: 'input', input: data }));
                }
            });

            terminal.onResize(({ cols, rows }) => {
                if (socket && isConnected && socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: 'resize', cols, rows }));
                }
            });

            return true;
        }

        function disconnect() {
            isConnected = false;
            if (socket) {
                socket.onclose = null;
                socket.onerror = null;
                socket.onmessage = null;
                try { socket.close(); } catch (e) {}
                socket = null;
            }
        }

        async function connect() {
            const ok = await initXterm();
            if (!ok) return;

            disconnect();
            setStatus('Iniciando servidor...', 'var(--text-muted)');

            let startRes;
            try {
                startRes = await KodeWeb.api(PLUGIN_ID, 'start', {
                    preset: config.preset,
                    path: currentPath || '',
                    connection_id: currentSshConnId || ''
                });
            } catch (e) {
                setStatus('Falha ao iniciar', 'var(--accent-danger)');
                terminal.writeln(`\r\n\x1b[31mERRO: ${e.message || 'Falha ao iniciar o servidor.'}\x1b[0m`);
                return;
            }

            if (cwdEl) {
                cwdEl.textContent = currentSshConnId
                    ? 'SSH'
                    : (startRes.cwd || '');
                cwdEl.title = cwdEl.textContent;
            }

            setStatus('Conectando...', 'var(--text-muted)');

            const ws = new WebSocket(buildWsUrl(startRes.ticket || '', startRes.port));
            socket = ws;

            ws.onopen = () => {
                if (socket !== ws) return;
                isConnected = true;
                setStatus('Conectado', 'var(--accent-success)');
                scheduleFit();
                terminal.clear();
                terminal.focus();

                const startPayload = {
                    type: 'start',
                    cols: terminal.cols || 120,
                    rows: terminal.rows || 30
                };
                if (currentSshConnId) {
                    startPayload.connection_id = currentSshConnId;
                }
                ws.send(JSON.stringify(startPayload));
                setTimeout(sendResize, 150);
            };

            ws.onmessage = (event) => {
                if (socket !== ws || !terminal) return;
                try {
                    const data = JSON.parse(event.data);
                    if (data.type === 'output' && typeof data.data === 'string') {
                        terminal.write(data.data);
                    } else if (data.type === 'error' && data.message) {
                        terminal.writeln(`\r\n\x1b[31m${data.message}\x1b[0m`);
                        setStatus('Erro', 'var(--accent-danger)');
                    } else if (data.type === 'status' && data.message) {
                        if (/encerrad/i.test(data.message)) {
                            setStatus('Encerrado', 'var(--text-muted)');
                        }
                    }
                } catch (e) {
                    terminal.write(event.data);
                }
            };

            ws.onclose = () => {
                if (socket !== ws) return;
                isConnected = false;
                setStatus('Desconectado', 'var(--accent-danger)');
                if (terminal) {
                    terminal.writeln('\r\n\x1b[31mConexão encerrada ou recusada.\x1b[0m');
                    if (config.preset === 'shell' && !currentSshConnId) {
                        terminal.writeln('\x1b[33mSe estiver no Windows (XAMPP), verifique se o iterm-server.bat está em execução ou clique em Reconectar.\x1b[0m');
                    }
                }
            };

            ws.onerror = (err) => {
                console.error('WebSocket Error:', err);
            };
        }

        KodeWeb.addTab(tabId, {
            title: config.title,
            render(container) {
                containerEl = container;
                container.style.background = xtermTheme().background;
                container.style.display = 'flex';
                container.style.flexDirection = 'column';
                container.innerHTML = `
                    <div style="padding: 8px 12px; background: var(--bg-secondary); border-bottom: 1px solid var(--border-color); display: flex; justify-content: space-between; align-items: center; gap: 10px;">
                        <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                            <span class="kw-iterm-title" style="color: var(--text-primary); font-weight: bold; font-size: 13px; white-space: nowrap;">${KodeWeb.escape(config.icon + ' ' + config.title)}</span>
                            <span class="kw-iterm-cwd" style="color: var(--text-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;"></span>
                        </div>
                        <div style="display: flex; align-items: center; gap: 10px; flex-shrink: 0;">
                            <span class="kw-iterm-status" style="font-size: 12px; color: var(--accent-danger);">Desconectado</span>
                            <button type="button" class="btn btn-sm btn-primary kw-iterm-reconnect">Reconectar</button>
                        </div>
                    </div>
                    <div class="kw-iterm-xterm" style="flex: 1; min-height: 0; width: 100%; overflow: hidden; padding: 6px; box-sizing: border-box;"></div>
                `;
                titleEl = container.querySelector('.kw-iterm-title');
                cwdEl = container.querySelector('.kw-iterm-cwd');
                statusEl = container.querySelector('.kw-iterm-status');
                xtermEl = container.querySelector('.kw-iterm-xterm');
                container.querySelector('.kw-iterm-reconnect').addEventListener('click', () => connect());
            },
            onShow() {
                scheduleFit();
                setTimeout(() => {
                    scheduleFit();
                    if (terminal) terminal.focus();
                }, 60);
            }
        });

        return {
            open(opts) {
                const o = opts || {};
                const nextPath = o.path !== undefined ? o.path : currentPath;
                const nextSsh = config.allowSsh ? (o.sshConnId || null) : null;
                const contextChanged = (nextPath !== currentPath) || (nextSsh !== currentSshConnId);

                currentPath = nextPath;
                currentSshConnId = nextSsh;

                const tabTitle = o.title || config.title;
                KodeWeb.openTab(tabId, tabTitle);
                if (titleEl) {
                    titleEl.textContent = config.icon + ' ' + tabTitle;
                }

                setTimeout(() => {
                    scheduleFit();
                    if (!isConnected || contextChanged || o.forceReconnect) {
                        connect();
                    } else if (terminal) {
                        terminal.focus();
                    }
                }, 80);
            }
        };
    }

    const shellTab = createTerminalTab('interactive_terminal', {
        preset: 'shell',
        icon: '💻',
        title: 'Terminal Interativo',
        allowSsh: true
    });

    const agyTab = createTerminalTab('interactive_terminal_agy', {
        preset: 'agy',
        icon: '✨',
        title: 'Antigravity (agy)',
        allowSsh: false
    });

    const claudeTab = createTerminalTab('interactive_terminal_claude', {
        preset: 'claude',
        icon: '🤖',
        title: 'Claude Code',
        allowSsh: false
    });

    // --- Botões na barra do terminal ---
    KodeWeb.addButton('terminal', {
        id: 'btn-add-interactive-terminal',
        icon: '💻',
        label: 'Interativo',
        title: 'Terminal Interativo (PTY / SSH)',
        onClick: () => shellTab.open({ path: getActiveDirPath(), sshConnId: null, title: 'Terminal Interativo' })
    });
    KodeWeb.addButton('terminal', {
        id: 'btn-open-agy-terminal',
        icon: '✨',
        label: 'Antigravity',
        title: 'Abrir Antigravity CLI (agy) na pasta atual',
        onClick: () => agyTab.open({ path: getActiveDirPath() })
    });
    KodeWeb.addButton('terminal', {
        id: 'btn-open-claude-terminal',
        icon: '🤖',
        label: 'Claude',
        title: 'Abrir Claude Code (claude) na pasta atual',
        onClick: () => claudeTab.open({ path: getActiveDirPath() })
    });

    // --- Itens no menu 🧩 Plugins ---
    KodeWeb.addButton('header', {
        icon: '💻',
        label: 'Terminal Interativo',
        onClick: () => shellTab.open({ path: getActiveDirPath(), sshConnId: null, title: 'Terminal Interativo' })
    });
    KodeWeb.addButton('header', {
        icon: '✨',
        label: 'Antigravity (agy)',
        onClick: () => agyTab.open({ path: getActiveDirPath() })
    });
    KodeWeb.addButton('header', {
        icon: '🤖',
        label: 'Claude Code (claude)',
        onClick: () => claudeTab.open({ path: getActiveDirPath() })
    });

    // --- Comandos na Paleta (Ctrl+Shift+P) ---
    KodeWeb.addCommand({
        id: 'interactive_terminal.open',
        title: 'Terminal Interativo: abrir',
        run: () => shellTab.open({ path: getActiveDirPath(), sshConnId: null, title: 'Terminal Interativo' })
    });
    KodeWeb.addCommand({
        id: 'interactive_terminal.open_agy',
        title: 'Terminal Interativo: abrir Antigravity (agy)',
        run: () => agyTab.open({ path: getActiveDirPath() })
    });
    KodeWeb.addCommand({
        id: 'interactive_terminal.open_claude',
        title: 'Terminal Interativo: abrir Claude Code (claude)',
        run: () => claudeTab.open({ path: getActiveDirPath() })
    });

    // --- Menu de contexto na árvore de arquivos ---
    KodeWeb.addFileMenu({
        icon: '✨',
        label: 'Abrir Antigravity (agy) aqui',
        when: (path) => !!path,
        run: (path, isDir) => agyTab.open({ path: dirFromTreeItem(path, isDir), forceReconnect: true })
    });
    KodeWeb.addFileMenu({
        icon: '🤖',
        label: 'Abrir Claude Code aqui',
        when: (path) => !!path,
        run: (path, isDir) => claudeTab.open({ path: dirFromTreeItem(path, isDir), forceReconnect: true })
    });
    KodeWeb.addFileMenu({
        icon: '💻',
        label: 'Abrir Terminal Interativo aqui',
        when: (path) => !!path,
        run: (path, isDir) => shellTab.open({
            path: dirFromTreeItem(path, isDir),
            sshConnId: null,
            title: 'Terminal Interativo',
            forceReconnect: true
        })
    });

    // --- Opções (Opções › Plugins › Configurar) ---
    KodeWeb.addOptions(PLUGIN_ID, KodeWeb.optionsForm([
        {
            key: 'agy_bin',
            label: 'Comando ou caminho do Antigravity (agy)',
            type: 'text',
            placeholder: 'agy',
            help: 'Padrão: "agy". Informe o caminho completo se não estiver no PATH do servidor.'
        },
        {
            key: 'agy_args',
            label: 'Argumentos extras do Antigravity (opcional)',
            type: 'text',
            placeholder: 'Ex: --model ...',
            help: 'Flags opcionais passadas ao abrir o agy.'
        },
        {
            key: 'claude_bin',
            label: 'Comando ou caminho do Claude Code (claude)',
            type: 'text',
            placeholder: 'claude',
            help: 'Padrão: "claude". Informe o caminho completo se não estiver no PATH do servidor.'
        },
        {
            key: 'claude_args',
            label: 'Argumentos extras do Claude Code (opcional)',
            type: 'text',
            placeholder: 'Ex: --continue',
            help: 'Flags opcionais passadas ao abrir o claude.'
        }
    ], {
        agy_bin: 'agy',
        agy_args: '',
        claude_bin: 'claude',
        claude_args: ''
    }));

    // Compatibilidade com abertura de SSH pelo modal de conexões SSH do KodeWeb
    window.openSshInteractiveTerminal = function (connId, connName) {
        if (typeof closeModal === 'function') closeModal('modal-ssh-connection');
        shellTab.open({
            sshConnId: connId,
            path: '',
            title: 'Terminal Interativo (SSH: ' + connName + ')',
            forceReconnect: true
        });
    };
})();
