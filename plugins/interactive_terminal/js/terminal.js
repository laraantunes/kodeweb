(function () {
    if (!window.KodeWeb) return;

    // Carregar xterm.js dinamicamente se não existir
    if (!window.Terminal) {
        const xtermCss = document.createElement('link');
        xtermCss.rel = 'stylesheet';
        xtermCss.href = 'https://cdn.jsdelivr.net/npm/xterm@5.3.0/css/xterm.min.css';
        document.head.appendChild(xtermCss);

        const xtermJs = document.createElement('script');
        xtermJs.src = 'https://cdn.jsdelivr.net/npm/xterm@5.3.0/lib/xterm.min.js';
        xtermJs.onload = () => {
            const xtermFit = document.createElement('script');
            xtermFit.src = 'https://cdn.jsdelivr.net/npm/xterm-addon-fit@0.8.0/lib/xterm-addon-fit.min.js';
            document.head.appendChild(xtermFit);
        };
        document.head.appendChild(xtermJs);
    }

    let socket = null;
    let terminal = null;
    let fitAddon = null;
    let resizeObserver = null;
    let fitRaf = null;
    let isConnected = false;
    let initAttempts = 0;

    function scheduleFit() {
        if (fitRaf) cancelAnimationFrame(fitRaf);
        fitRaf = requestAnimationFrame(() => {
            fitRaf = null;
            if (!fitAddon || !pluginContainer || pluginContainer.classList.contains('hidden')) return;
            const el = document.getElementById('xterm-container');
            if (!el || el.clientWidth === 0 || el.clientHeight === 0) return;
            fitAddon.fit();
        });
    }

    // Aba do terminal (KodeWeb.addTab): cabeçalho com status e o container do xterm.
    let pluginContainer = null;
    KodeWeb.addTab('interactive_terminal', {
        title: 'Terminal Interativo',
        render(container) {
            pluginContainer = container;
            container.style.background = '#000000';
            container.style.display = 'flex';
            container.style.flexDirection = 'column';
            container.innerHTML = `
                <div style="padding: 10px; background: var(--bg-secondary); border-bottom: 1px solid var(--border-color); display: flex; justify-content: space-between; align-items: center;">
                    <div style="color: var(--text-primary); font-weight: bold; font-size: 13px;">Terminal Interativo</div>
                    <div>
                        <span id="xterm-status" style="margin-right: 15px; font-size: 12px; color: var(--accent-danger);">Desconectado</span>
                        <button id="xterm-reconnect-btn" class="btn btn-sm btn-primary">Reconectar</button>
                    </div>
                </div>
                <div id="xterm-container" style="flex: 1; min-height: 0; width: 100%; overflow: hidden; padding: 5px; box-sizing: border-box;"></div>
            `;
            container.querySelector('#xterm-reconnect-btn').addEventListener('click', connectWebSocket);
        },
        onShow() {
            scheduleFit();
            setTimeout(scheduleFit, 50);
        }
    });

    // Abre a aba e conecta (local ou SSH, conforme window.interactiveTerminalSshConnId).
    function openTerminalTab(title) {
        KodeWeb.openTab('interactive_terminal', title);
        setTimeout(() => {
            scheduleFit();
            if (!isConnected) connectWebSocket();
        }, 100);
    }

    function initXterm() {
        if (terminal) return;
        if (!window.Terminal || !window.FitAddon) {
            initAttempts++;
            if (initAttempts > 50) {
                document.getElementById('xterm-status').innerText = 'Erro ao carregar (Pressione F5)';
                document.getElementById('xterm-status').style.color = 'var(--accent-danger)';
                return;
            }
            setTimeout(initXterm, 100);
            return;
        }

        terminal = new Terminal({
            cursorBlink: true,
            theme: {
                background: '#000000',
                foreground: '#f8f8f2'
            },
            fontFamily: 'Consolas, "Courier New", monospace',
            fontSize: 14
        });

        fitAddon = new FitAddon.FitAddon();
        terminal.loadAddon(fitAddon);

        const xtermEl = document.getElementById('xterm-container');
        terminal.open(xtermEl);
        fitAddon.fit();

        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(scheduleFit);
            resizeObserver.observe(xtermEl);
        }

        window.addEventListener('resize', scheduleFit);

        terminal.onData(data => {
            if (socket && isConnected) {
                socket.send(JSON.stringify({ type: 'input', input: data }));
            }
        });
    }

    let wsTicket = '';
    async function connectWebSocket() {
        if (!terminal) {
            initXterm();
            // Wait for terminal to finish initialization
            setTimeout(connectWebSocket, 200);
            return;
        }

        document.getElementById('xterm-status').innerText = 'Iniciando servidor...';
        document.getElementById('xterm-status').style.color = 'var(--text-muted)';

        try {
            // Chama a API PHP para iniciar o servidor (se já não estiver rodando)
            const res = await fetch('plugins/interactive_terminal/api/start-server.php');
            const data = await res.json();
            wsTicket = data.ticket || '';
            
            if (!data.success) {
                document.getElementById('xterm-status').innerText = 'Falha no Servidor';
                document.getElementById('xterm-status').style.color = 'var(--accent-danger)';
                if (terminal) {
                    terminal.writeln(`\r\n\x1b[31mERRO: ${data.message}\x1b[0m`);
                }
                return;
            }
        } catch (e) {
            console.error("Erro ao tentar iniciar o servidor:", e);
        }

        document.getElementById('xterm-status').innerText = 'Conectando...';

        if (socket) {
            socket.onclose = null;
            socket.close();
        }

        // Delay para garantir que o server iniciou
        setTimeout(() => {
            const host = window.location.hostname || '127.0.0.1';
            const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
            
            let wsUrl = `${wsProtocol}://${host}:28422`;
            
            // Em ambiente HTTPS (geralmente produção), usamos um proxy reverso para contornar firewalls e usar SSL
            if (window.location.protocol === 'https:') {
                let pathname = window.location.pathname.replace(/\/[^\/]*$/, ''); // Pega o diretório atual
                if (pathname === '/') pathname = '';
                wsUrl = `${wsProtocol}://${window.location.host}${pathname}/ws-terminal`;
            }

            socket = new WebSocket(wsUrl + (wsUrl.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(wsTicket));

            socket.onopen = () => {
                isConnected = true;
                document.getElementById('xterm-status').innerText = 'Conectado';
                document.getElementById('xterm-status').style.color = 'var(--accent-success)';
                if (terminal) {
                    terminal.clear();
                    terminal.writeln('\x1b[32mConectado ao servidor do terminal interativo.\x1b[0m');
                }
                
                const startPayload = { type: 'start' };
                if (window.interactiveTerminalSshConnId) {
                    startPayload.connection_id = window.interactiveTerminalSshConnId;
                }
                
                socket.send(JSON.stringify(startPayload));
            };

            socket.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    if (data.type === 'output' && terminal) {
                        terminal.write(data.data);
                    } else if (data.type === 'status' || data.type === 'error') {
                        // ignore or log
                    }
                } catch (e) {
                    if (terminal) terminal.write(event.data);
                }
            };

            socket.onclose = () => {
                isConnected = false;
                document.getElementById('xterm-status').innerText = 'Desconectado';
                document.getElementById('xterm-status').style.color = 'var(--accent-danger)';
                if (terminal) {
                    terminal.writeln('\r\n\x1b[31mConexão perdida ou recusada.\x1b[0m');
                    terminal.writeln('\x1b[33mSe você estiver no Windows, o servidor não pode iniciar automaticamente no painel do XAMPP.\x1b[0m');
                    terminal.writeln('\x1b[33mPor favor, vá na pasta do kodeweb e dê um duplo clique no arquivo \x1b[1miterm-server.bat\x1b[22m\x1b[0m');
                }
            };

            socket.onerror = (error) => {
                console.error("WebSocket Error: ", error);
            };
        }, 1000);
    }

    // Botão na barra do painel de terminais e comando na paleta.
    KodeWeb.addButton('terminal', {
        id: 'btn-add-interactive-terminal',
        icon: '💻',
        label: 'Interativo',
        title: 'Terminal Interativo (WS)',
        onClick: () => {
            window.interactiveTerminalSshConnId = null; // Clear SSH context for local
            openTerminalTab('Terminal Interativo');
        }
    });
    KodeWeb.addCommand({
        id: 'interactive_terminal.open',
        title: 'Terminal Interativo: abrir',
        run: () => {
            window.interactiveTerminalSshConnId = null;
            openTerminalTab('Terminal Interativo');
        }
    });

    // Add global function for SSH Interactive Terminal
    window.openSshInteractiveTerminal = function(connId, connName) {
        if (typeof closeModal === 'function') closeModal('modal-ssh-connection');
        
        // Disconnect if already connected to a different context
        if (socket && isConnected) {
            socket.close();
            terminal.clear();
        }
        
        window.interactiveTerminalSshConnId = connId;
        openTerminalTab('Terminal Interativo (SSH: ' + connName + ')');
    };
})();
