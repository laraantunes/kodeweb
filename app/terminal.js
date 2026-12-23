// 7. Terminal Operations
function updateTerminalPrompt(cwd, termId = null) {
    termId = termId || state.activeTerminalId;
    if (!state.terminals[termId]) return;
    state.terminals[termId].cwd = cwd;
    
    if (termId === state.activeTerminalId) {
        const shortCwd = (cwd || '').replace(state.workspaceRoot || '', 'Workspace');
        const username = state.username || 'user';
        document.getElementById('terminal-prompt-path').textContent = `${username}@kodeweb:${shortCwd}$`;
    }
}

function writeToTerminalConsole(text, type = 'output', termId = null) {
    termId = termId || state.activeTerminalId;
    if (!state.terminals[termId]) return;
    
    const line = document.createElement('div');
    line.className = 'terminal-line';
    
    if (type === 'cmd') {
        const prefix = document.createElement('span');
        prefix.className = 'terminal-prompt-prefix';
        prefix.textContent = text.prefix;
        
        const cmdText = document.createTextNode(` ${text.cmd}`);
        line.appendChild(prefix);
        line.appendChild(cmdText);
    } else {
        line.textContent = text;
        if (type === 'error') line.style.color = 'var(--accent-error)';
    }
    
    state.terminals[termId].outputHTML += line.outerHTML;
    
    if (termId === state.activeTerminalId) {
        const consoleDiv = document.getElementById('terminal-console');
        consoleDiv.appendChild(line);
        consoleDiv.scrollTop = consoleDiv.scrollHeight;
    }
}

async function executeTerminalCommand(cmd, termId = null) {
    try {
        termId = termId || state.activeTerminalId;
        const term = state.terminals[termId];
        if (!term) return;
        
        cmd = cmd.trim();
        if (!cmd) return;
        
        if (term.reconnect) return;
        
        term.history.push(cmd);
        term.historyIndex = term.history.length;
        saveTerminalState();
        
        const cwd = term.cwd || '';
        const wsRoot = state.workspaceRoot || '';
        const shortCwd = cwd.replace(wsRoot, 'Workspace');
        const username = state.username || 'user';
        const promptPath = term.type === 'ssh' ? `ssh@kodeweb:${cwd}$` : `${username}@kodeweb:${shortCwd}$`;
        
        writeToTerminalConsole({ prefix: promptPath, cmd: cmd }, 'cmd', termId);
    
    if (cmd === 'clear' || cmd === 'cls') {
        term.outputHTML = '';
        if (termId === state.activeTerminalId) {
            document.getElementById('terminal-console').innerHTML = '';
        }
        return;
    }
    
    const formData = new FormData();
    if (term.type === 'ssh') {
        formData.append('action', 'ssh_terminal_cmd');
        formData.append('connection_id', term.connId);
    } else {
        formData.append('action', 'terminal_cmd');
    }
    formData.append('cmd', cmd);
    formData.append('terminal_id', termId);
    
    try {
        const response = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await response.json();
        
        if (data.success) {
            if (data.output) writeToTerminalConsole(data.output, 'output', termId);
            updateTerminalPrompt(data.cwd, termId);
            if (data.autocomplete_list) {
                state.terminals[termId].autocompleteList = data.autocomplete_list;
            }
        } else {
            writeToTerminalConsole(data.message || 'Erro desconhecido.', 'error', termId);
        }
    } catch (err) {
        writeToTerminalConsole("Falha de conexão com o servidor: " + err.message, 'error', termId);
        console.error("API error in terminal:", err);
    }
    } catch (criticalErr) {
        console.error("Critical error in executeTerminalCommand:", criticalErr);
        alert("Erro no terminal: " + criticalErr.message);
    }
}

function extractTerminalToken(beforeCursor) {
    let i = 0;
    let tokenStart = 0;
    let openQuote = '';
    while (i < beforeCursor.length) {
        const ch = beforeCursor[i];
        if (openQuote) {
            if (ch === openQuote) openQuote = '';
        } else if (ch === '"' || ch === "'") {
            openQuote = ch;
            if (i === 0 || /\s/.test(beforeCursor[i - 1])) {
                tokenStart = i;
            }
        } else if (/\s/.test(ch)) {
            tokenStart = i + 1;
        }
        i++;
    }
    const rawToken = beforeCursor.slice(tokenStart);
    const quote = (openQuote && rawToken.startsWith(openQuote)) ? openQuote : '';
    const token = quote ? rawToken.slice(1) : rawToken;
    return { tokenStart, quote, token };
}

function formatTerminalCompletedToken(fullPath, quote, isExactFile) {
    const needsQuote = Boolean(quote) || /\s/.test(fullPath);
    if (!needsQuote) return fullPath;
    const q = quote || '"';
    return isExactFile ? `${q}${fullPath}${q}` : `${q}${fullPath}`;
}

async function handleTerminalTabComplete(input) {
    const termId = state.activeTerminalId;
    const term = state.terminals[termId];
    if (!term || term.reconnect) return;

    const val = input.value;
    const cursorPos = typeof input.selectionStart === 'number' ? input.selectionStart : val.length;
    const before = val.slice(0, cursorPos);
    const after = val.slice(cursorPos);

    const { tokenStart, quote, token } = extractTerminalToken(before);
    const hasPathSep = token.includes('/') || token.includes('\\') || token.startsWith('~');
    const seq = (term._completeSeq = (term._completeSeq || 0) + 1);

    let dirPrefix = '';
    let matches = [];

    if (!hasPathSep && Array.isArray(term.autocompleteList) && term.autocompleteList.length > 0) {
        const showHidden = token.startsWith('.');
        const lower = token.toLowerCase();
        matches = term.autocompleteList
            .filter(item => {
                if (!showHidden && item.startsWith('.')) return false;
                return lower === '' || item.toLowerCase().startsWith(lower);
            })
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    } else {
        try {
            const formData = new FormData();
            if (term.type === 'ssh') {
                formData.append('action', 'ssh_terminal_complete');
                formData.append('connection_id', term.connId);
            } else {
                formData.append('action', 'terminal_complete');
            }
            formData.append('terminal_id', termId);
            formData.append('prefix', token);

            const response = await fetch(getApiUrl(formData.get('action')), {
                method: 'POST',
                body: formData,
                kwBackground: true
            });
            const data = await response.json();
            if (term._completeSeq !== seq || input.value !== val) return;
            if (!data.success || !Array.isArray(data.matches)) return;
            dirPrefix = data.dir || '';
            matches = data.matches;
        } catch (err) {
            return;
        }
    }

    if (matches.length === 0) return;

    const partial = token.slice(dirPrefix.length);
    const replaceToken = (completedPath, isExactFile) => {
        const formatted = formatTerminalCompletedToken(completedPath, quote, isExactFile);
        const newBefore = before.slice(0, tokenStart) + formatted;
        input.value = newBefore + after;
        input.setSelectionRange(newBefore.length, newBefore.length);
    };

    if (matches.length === 1) {
        const match = matches[0];
        const isDir = match.endsWith('/') || match.endsWith('\\');
        replaceToken(dirPrefix + match, !isDir);
        return;
    }

    let commonPrefix = matches[0];
    for (let i = 1; i < matches.length; i++) {
        let j = 0;
        while (
            j < commonPrefix.length &&
            j < matches[i].length &&
            commonPrefix[j].toLowerCase() === matches[i][j].toLowerCase()
        ) {
            j++;
        }
        commonPrefix = commonPrefix.substring(0, j);
    }

    if (commonPrefix.length > partial.length) {
        replaceToken(dirPrefix + commonPrefix, false);
    } else {
        writeToTerminalConsole(matches.join('  '), 'output', termId);
    }
}


// 9. Multiple Terminals Management
function createTerminalTab(cwd = '', type = 'local', connId = null, reconnect = false) {
    state.terminalCounter++;
    const termId = 'term-' + state.terminalCounter;
    
    let name = 'Terminal ' + state.terminalCounter;
    if (type === 'ssh') name = '🔒 SSH ' + state.terminalCounter;
    
    state.terminals[termId] = {
        id: termId,
        name: name,
        cwd: cwd || (type === 'local' ? state.workspaceRoot : '') || '',
        history: [],
        historyIndex: -1,
        autocompleteList: [],
        type: type,
        connId: connId,
        reconnect: reconnect,
        outputHTML: '<div class="terminal-line" style="color: var(--text-muted);">KodeWeb Terminal Emulator - Inicializado.</div>'
    };
    
    saveTerminalState();
    
    // Add to UI
    renderTerminalTabs();
    activateTerminalTab(termId);
    
    // Initialize
    if (type === 'ssh') {
        if (reconnect) {
            state.terminals[termId].outputHTML += `<br><div style="color:var(--accent-error)">Sessão SSH Desconectada.</div><button class="btn btn-sm btn-primary" onclick="reconnectSshTerminal('${termId}')" style="margin-top:10px;">Reconectar</button>`;
            if (state.activeTerminalId === termId) document.getElementById('terminal-console').innerHTML = state.terminals[termId].outputHTML;
        } else {
            executeTerminalCommand('', termId);
        }
    } else {
        executeTerminalCommand('', termId);
    }
}

window.reconnectSshTerminal = function(termId) {
    const term = state.terminals[termId];
    if (term) {
        term.reconnect = false;
        term.outputHTML = '<div class="terminal-line" style="color: var(--text-muted);">Reconectando...</div>';
        if (state.activeTerminalId === termId) document.getElementById('terminal-console').innerHTML = term.outputHTML;
        executeTerminalCommand('', termId);
    }
}

function closeTerminalTab(termId) {
    const keys = Object.keys(state.terminals);
    if (keys.length <= 1) return; // Don't close the last terminal
    
    delete state.terminals[termId];
    
    saveTerminalState();
    if (state.activeTerminalId === termId) {
        const remainingKeys = Object.keys(state.terminals);
        activateTerminalTab(remainingKeys[remainingKeys.length - 1]);
    } else {
        renderTerminalTabs();
    }
}

function activateTerminalTab(termId) {
    if (!state.terminals[termId]) return;
    
    state.activeTerminalId = termId;
    const term = state.terminals[termId];
    
    // Update console
    document.getElementById('terminal-console').innerHTML = term.outputHTML;
    document.getElementById('terminal-console').scrollTop = document.getElementById('terminal-console').scrollHeight;
    
    // Update prompt
    updateTerminalPrompt(term.cwd, termId);
    
    // Save state
    saveTerminalState();
    
    // Render tabs
    renderTerminalTabs();
    
    // Focus input
    document.getElementById('terminal-input').focus();
}

function renderTerminalTabs() {
    const container = document.getElementById('terminal-tabs-container');
    if (!container) return;
    container.innerHTML = '';
    
    Object.values(state.terminals).forEach(term => {
        const tab = document.createElement('div');
        tab.className = 'tab terminal-tab';
        if (term.id === state.activeTerminalId) tab.classList.add('active');
        tab.dataset.id = term.id;
        tab.draggable = true;
        
        tab.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', term.id);
            tab.classList.add('dragging');
            setTimeout(() => tab.style.opacity = '0.5', 0);
        });
        
        tab.addEventListener('dragend', () => {
            tab.classList.remove('dragging');
            tab.style.opacity = '1';
            saveTerminalState();
        });
        
        tab.addEventListener('dragover', (e) => {
            e.preventDefault();
            const draggingTab = container.querySelector('.dragging');
            if (draggingTab && draggingTab !== tab) {
                const rect = tab.getBoundingClientRect();
                const offset = e.clientX - rect.left - (rect.width / 2);
                if (offset < 0) {
                    container.insertBefore(draggingTab, tab);
                } else {
                    container.insertBefore(draggingTab, tab.nextSibling);
                }
            }
        });
        
        const title = document.createElement('span');
        title.textContent = term.name;
        title.title = "Duplo clique para renomear";
        title.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            showPrompt("Renomear Terminal", "Digite o novo nome:", term.name, (newName) => {
                if (newName && newName.trim()) {
                    term.name = newName.trim();
                    saveTerminalState();
                    renderTerminalTabs();
                }
            });
        });
        tab.appendChild(title);
        
        if (Object.keys(state.terminals).length > 1) {
            const closeBtn = document.createElement('span');
            closeBtn.className = 'tab-close';
            closeBtn.textContent = '×';
            closeBtn.style.marginLeft = '4px';
            closeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeTerminalTab(term.id);
            });
            tab.appendChild(closeBtn);
        }
        
        tab.addEventListener('click', () => {
            activateTerminalTab(term.id);
        });
        
        tab.addEventListener('mousedown', (e) => {
            if (e.button === 1) { // Middle click
                e.preventDefault();
                e.stopPropagation();
                if (Object.keys(state.terminals).length > 1) {
                    closeTerminalTab(term.id);
                }
            }
        });
        
        container.appendChild(tab);
    });
}

// Add event listener for new terminal button
document.addEventListener('DOMContentLoaded', () => {
    const addTermBtn = document.getElementById('btn-add-terminal');
    if (addTermBtn) {
        addTermBtn.addEventListener('click', () => {
            const currentCwd = state.terminals[state.activeTerminalId] && state.terminals[state.activeTerminalId].type === 'local' 
                ? state.terminals[state.activeTerminalId].cwd 
                : '';
            createTerminalTab(currentCwd, 'local');
        });
    }
    
    const addSshTermBtn = document.getElementById('btn-add-ssh-terminal');
    if (addSshTermBtn) {
        addSshTermBtn.addEventListener('click', () => {
            document.getElementById('modal-ssh-connection').classList.add('active');
            switchSshModalTab('list');
        });
    }
    
    const container = document.getElementById('terminal-tabs-container');
    if (container) {
        container.addEventListener('dblclick', (e) => {
            if (e.target === container) {
                const currentCwd = state.terminals[state.activeTerminalId] && state.terminals[state.activeTerminalId].type === 'local' 
                    ? state.terminals[state.activeTerminalId].cwd 
                    : '';
                createTerminalTab(currentCwd, 'local');
            }
        });
    }
    
    const formSsh = document.getElementById("form-ssh-connection");
    if (formSsh) {
        formSsh.addEventListener("submit", (e) => {
            e.preventDefault();
            saveSshConnection();
        });
    }
    
    if (!restoreTerminalState() || Object.keys(state.terminals).length === 0) {
        createTerminalTab();
    }
});

function saveTerminalState() {
    const termState = {
        terminals: {},
        activeTerminalId: state.activeTerminalId,
        terminalCounter: state.terminalCounter
    };
    
    const domTabs = document.querySelectorAll('#terminal-tabs-container .terminal-tab');
    let orderedIds = [];
    if (domTabs.length > 0) {
        domTabs.forEach(t => orderedIds.push(t.dataset.id));
    } else {
        orderedIds = Object.keys(state.terminals);
    }
    
    orderedIds.forEach(id => {
        if (!state.terminals[id]) return;
        const term = state.terminals[id];
        termState.terminals[id] = {
            id: term.id,
            name: term.name,
            cwd: term.cwd,
            history: term.history,
            historyIndex: term.historyIndex,
            type: term.type || 'local',
            connId: term.connId || null,
            reconnect: term.type === 'ssh' ? true : false
        };
    });
    
    try {
        localStorage.setItem('kodeweb_terminals', JSON.stringify(termState));
    } catch(e) {
        console.warn('Could not save terminal state to localStorage', e);
    }
}
function restoreTerminalState() {
    try {
        const saved = localStorage.getItem('kodeweb_terminals');
        if (saved) {
        try {
            const data = JSON.parse(saved);
            if (data.terminals && Object.keys(data.terminals).length > 0) {
                state.terminals = {};
                for (const [id, term] of Object.entries(data.terminals)) {
                    state.terminals[id] = {
                        ...term,
                        reconnect: term.type === 'ssh' ? true : false,
                        autocompleteList: [],
                        outputHTML: term.type === 'ssh' 
                            ? '<div class="terminal-line" style="color: var(--text-muted);">Sessão SSH Restaurada.</div><br><div style="color:var(--accent-error)">Sessão Desconectada.</div><button class="btn btn-sm btn-primary" onclick="reconnectSshTerminal(\'' + id + '\')" style="margin-top:10px;">Reconectar</button>'
                            : '<div class="terminal-line" style="color: var(--text-muted);">KodeWeb Terminal Emulator - Restaurado.</div>'
                    };
                }
                state.activeTerminalId = data.activeTerminalId;
                if (!state.terminals[state.activeTerminalId]) {
                    state.activeTerminalId = Object.keys(state.terminals)[0];
                }
                state.terminalCounter = data.terminalCounter || Object.keys(state.terminals).length;
                
                renderTerminalTabs();
                if (state.activeTerminalId) {
                    activateTerminalTab(state.activeTerminalId);
                }
                return true;
            }
        } catch (e) {
            console.error('Failed to parse terminal state', e);
        }
    }
    } catch(e) {
        console.warn('Could not read terminal state from localStorage', e);
    }
    return false;
}

// SSH Connection Logic
window.switchSshModalTab = function(tabId, reset = false) {
    const listBtn = document.getElementById("ssh-tab-list-btn");
    const formBtn = document.getElementById("ssh-tab-form-btn");
    const listView = document.getElementById("ssh-modal-list-view");
    const formView = document.getElementById("ssh-modal-form-view");
    
    if (tabId === "list") {
        listBtn.classList.add("active");
        formBtn.classList.remove("active");
        listView.classList.remove("hidden");
        formView.classList.add("hidden");
        loadSshConnections();
    } else {
        formBtn.classList.add("active");
        listBtn.classList.remove("active");
        formView.classList.remove("hidden");
        listView.classList.add("hidden");
        if (reset) {
            document.getElementById("form-ssh-connection").reset();
            document.getElementById("ssh-conn-id").value = "";
        }
    }
}

async function loadSshConnections() {
    const ul = document.getElementById("ssh-connections-list");
    ul.innerHTML = '<li style="color:var(--text-muted); font-size:12px; text-align:center; padding:15px;">Carregando conexões...</li>';
    
    try {
        const formData = new FormData();
        formData.append("action", "ssh_connections_list");
        const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await res.json();
        
        if (!data.success) throw new Error(data.message || "Erro");
        
        ul.innerHTML = "";
        if (!data.connections || data.connections.length === 0) {
            ul.innerHTML = '<li style="color:var(--text-muted); font-size:12px; text-align:center; padding:15px;">Nenhuma conexão salva.</li>';
            return;
        }
        
        data.connections.forEach(conn => {
            const li = document.createElement("li");
            li.style.padding = "10px 15px";
            li.style.borderBottom = "1px solid var(--border-color)";
            li.style.display = "flex";
            li.style.justifyContent = "space-between";
            li.style.alignItems = "center";
            
            const infoDiv = document.createElement("div");
            infoDiv.innerHTML = `
                <div style="font-weight: 500; font-size: 13px;">${escapeHTML(conn.name)}</div>
                <div class="db-conn-meta">${escapeHTML(conn.username)}@${escapeHTML(conn.host)}:${conn.port || 22}</div>
            `;
            li.appendChild(infoDiv);
            
            const actionsDiv = document.createElement("div");
            actionsDiv.className = "db-conn-actions";
            
            const connectBtn = document.createElement("button");
            connectBtn.className = "action-icon-btn";
            connectBtn.innerHTML = "🖥️ Conectar";
            connectBtn.addEventListener("click", () => openSshTerminal(conn.id, conn.name));
            actionsDiv.appendChild(connectBtn);
            
            const interactiveBtn = document.createElement("button");
            interactiveBtn.className = "action-icon-btn";
            interactiveBtn.innerHTML = "💻 Interativo";
            interactiveBtn.addEventListener("click", () => {
                if (typeof openSshInteractiveTerminal === 'function') {
                    openSshInteractiveTerminal(conn.id, conn.name);
                }
            });
            actionsDiv.appendChild(interactiveBtn);
            
            const editBtn = document.createElement("button");
            editBtn.className = "action-icon-btn";
            editBtn.innerHTML = "✏️";
            editBtn.addEventListener("click", () => {
                switchSshModalTab("form");
                document.getElementById("ssh-conn-id").value = conn.id;
                document.getElementById("ssh-conn-name").value = conn.name;
                document.getElementById("ssh-host").value = conn.host;
                document.getElementById("ssh-port").value = conn.port || "22";
                document.getElementById("ssh-username").value = conn.username;
                document.getElementById("ssh-password").value = conn.has_password ? "********" : "";
            });
            actionsDiv.appendChild(editBtn);
            
            const deleteBtn = document.createElement("button");
            deleteBtn.className = "action-icon-btn danger";
            deleteBtn.innerHTML = "❌";
            deleteBtn.addEventListener("click", () => deleteSshConnection(conn.id));
            actionsDiv.appendChild(deleteBtn);
            
            li.appendChild(actionsDiv);
            ul.appendChild(li);
        });
    } catch (e) {
        ul.innerHTML = '<li style="color:var(--accent-danger); font-size:12px; text-align:center; padding:15px;">Erro ao carregar conexões.</li>';
    }
}

window.openSshTerminal = function(connId, connName) {
    closeModal('modal-ssh-connection');
    createTerminalTab('', 'ssh', connId, false);
}

async function saveSshConnection() {
    const id = document.getElementById("ssh-conn-id").value;
    const name = document.getElementById("ssh-conn-name").value;
    const host = document.getElementById("ssh-host").value;
    const port = document.getElementById("ssh-port").value;
    const username = document.getElementById("ssh-username").value;
    const password = document.getElementById("ssh-password").value;
    
    const formData = new FormData();
    formData.append("action", "ssh_connection_save");
    formData.append("id", id);
    formData.append("name", name);
    formData.append("host", host);
    formData.append("port", port);
    formData.append("username", username);
    formData.append("password", password);
    
    try {
        const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await res.json();
        
        if (data.success) {
            showToast("Conexão SSH salva com sucesso", "success");
            document.getElementById("form-ssh-connection").reset();
            document.getElementById("ssh-conn-id").value = "";
            switchSshModalTab("list");
        } else {
            showToast(data.message, "error");
        }
    } catch (e) {
        showToast("Erro ao salvar conexão", "error");
    }
}

window.testSshConnection = async function() {
    const host = document.getElementById("ssh-host").value;
    const port = document.getElementById("ssh-port").value;
    const username = document.getElementById("ssh-username").value;
    const password = document.getElementById("ssh-password").value;
    
    if (!host) {
        showToast("Preencha o Host.", "error");
        return;
    }
    
    const formData = new FormData();
    formData.append("action", "ssh_test_connection");
    formData.append("host", host);
    formData.append("port", port);
    formData.append("username", username);
    formData.append("password", password);
    
    const btn = event.target;
    const oldText = btn.innerHTML;
    btn.innerHTML = "⏳ Testando...";
    btn.disabled = true;
    
    try {
        const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await res.json();
        if (data.success) {
            showToast(data.message, "success");
        } else {
            showToast(data.message, "error");
        }
    } catch (e) {
        showToast("Erro de comunicação.", "error");
    } finally {
        btn.innerHTML = oldText;
        btn.disabled = false;
    }
}

window.deleteSshConnection = function(id) {
    showConfirm("Tem certeza que deseja remover esta conexão SSH?", async () => {
        const formData = new FormData();
        formData.append("action", "ssh_connection_delete");
        formData.append("id", id);
        
        try {
            const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
            const data = await res.json();
            if (data.success) {
                showToast("Conexão removida.", "success");
                loadSshConnections();
            } else {
                showToast(data.message, "error");
            }
        } catch (e) {
            showToast("Erro de rede.", "error");
        }
    });
}

// --- Options Modal Functions ---

function openOptionsModal() {
    switchOptionsTab('conn');
    document.getElementById('modal-options').classList.add('active');
}

function switchOptionsTab(tab) {
    const tabs = ['conn', 'env', 'interface', 'editor', 'user', 'plugins', 'about'];
    tabs.forEach(t => {
        const btn = document.getElementById(`options-tab-${t}-btn`);
        const view = document.getElementById(`options-${t}-view`);
        if (btn) btn.classList.toggle('active', t === tab);
        if (view) {
            if (t === tab) {
                view.classList.remove('hidden');
            } else {
                view.classList.add('hidden');
            }
        }
    });

    if (tab === 'interface') {
        document.getElementById('options-interface-theme').value = KodeWebTheme.get();
    } else if (tab === 'editor') {
        const themeSelect = document.getElementById('options-editor-theme');
        if (themeSelect && window.EDITOR_THEME) {
            themeSelect.value = window.EDITOR_THEME;
        }
        const p = editorPrefs();
        document.getElementById('options-editor-font').value = p.font_family;
        document.getElementById('options-editor-size').value = p.font_size;
        document.getElementById('options-editor-tab').value = String(p.tab_size);
        document.getElementById('options-editor-soft').value = p.soft_tabs ? '1' : '0';
        document.getElementById('options-editor-wrap').checked = !!p.wrap;
        document.getElementById('options-editor-invisibles').checked = !!p.show_invisibles;
        document.getElementById('options-editor-editorconfig').checked = !!p.editorconfig;
    } else if (tab === 'plugins') {
        loadPluginsConfig();
    }
}

/** Applies the theme right away and keeps the choice on the server; goes back if it cannot be saved. */
async function saveInterfaceTheme(theme) {
    const previous = KodeWebTheme.get();
    KodeWebTheme.set(theme);
    try {
        const formData = new FormData();
        formData.append('action', 'save_interface_theme');
        formData.append('theme', theme);
        const response = await fetch(getApiUrl('save_interface_theme'), { method: 'POST', body: formData });
        const data = await response.json();
        if (!data.success) throw new Error(data.message || data.error || 'Resposta inválida do servidor.');
        showToast('Tema da interface salvo.', 'success');
    } catch (err) {
        KodeWebTheme.set(previous);
        document.getElementById('options-interface-theme').value = previous;
        showToast('Erro ao salvar o tema da interface: ' + err.message, 'error');
    }
}

async function saveOptionsEditor(event) {
    event.preventDefault();
    const theme = document.getElementById('options-editor-theme').value;
    
    try {
        const formData = new FormData();
        formData.append('action', 'save_editor_theme');
        formData.append('theme', theme);
        const prefs = {
            font_family: document.getElementById('options-editor-font').value,
            font_size: Math.max(10, Math.min(28, parseInt(document.getElementById('options-editor-size').value, 10) || 14)),
            tab_size: parseInt(document.getElementById('options-editor-tab').value, 10),
            soft_tabs: document.getElementById('options-editor-soft').value === '1',
            wrap: document.getElementById('options-editor-wrap').checked,
            show_invisibles: document.getElementById('options-editor-invisibles').checked,
            editorconfig: document.getElementById('options-editor-editorconfig').checked
        };
        Object.entries(prefs).forEach(([k, v]) => formData.append(k, typeof v === 'boolean' ? (v ? '1' : '0') : v));
        
        const response = await fetch(getApiUrl('save_editor_theme'), { method: 'POST', body: formData });
        
        const data = await response.json();
        if (data.success) {
            window.EDITOR_THEME = theme;
            window.EDITOR_PREFS = prefs;
            applyEditorPrefs();
            
            // Apply theme to active editor
            if (state.editor) {
                state.editor.setTheme("ace/theme/" + theme);
            }
            
            // Apply theme to DB SQL textarea if ace is used there
            if (state.dbExplorer && state.dbExplorer.customQueryEditor) {
                state.dbExplorer.customQueryEditor.setTheme("ace/theme/" + theme);
            }

            showToast("Preferências do editor salvas.", "success");
        } else {
            showToast("Erro: " + (data.message || data.error), "error");
        }
    } catch (err) {
        showToast("Erro ao atualizar tema do editor.", "error");
    }
}

async function saveOptionsEnv(event) {
    event.preventDefault();
    const isLocal = document.getElementById('options-env-local').checked;
    
    try {
        const formData = new FormData();
        formData.append('action', 'update_env');
        formData.append('local_env', isLocal);
        
        const response = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        
        const data = await response.json();
        if (data.success) {
            state.localEnv = isLocal;
            showToast("Ambiente atualizado com sucesso. A página será recarregada.", "success");
            setTimeout(() => window.location.reload(), 1500);
        } else {
            showToast("Erro: " + (data.message || data.error), "error");
        }
    } catch (err) {
        showToast("Erro ao atualizar ambiente.", "error");
    }
}

async function saveOptionsUser(event) {
    event.preventDefault();
    const username = document.getElementById('options-username').value;
    const password = document.getElementById('options-password').value;
    
    if (!username) {
        showToast("O nome de usuário é obrigatório.", "warning");
        return;
    }
    
    try {
        const formData = new FormData();
        formData.append('action', 'update_user');
        formData.append('username', username);
        formData.append('password', password);
        
        const response = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        
        const data = await response.json();
        if (data.success) {
            showToast("Usuário atualizado com sucesso. Faça login novamente.", "success");
            closeModal('modal-options');
            setTimeout(() => window.location.href = 'logout.php', 1500);
        } else {
            showToast("Erro: " + (data.message || data.error), "error");
        }
    } catch (err) {
        showToast("Erro ao atualizar usuário.", "error");
    }
}

async function loadPluginsConfig() {
    const listContainer = document.getElementById('options-plugins-list');
    if (!listContainer) return;

    const searchInput = document.getElementById('options-plugins-search');
    const clearBtn = document.getElementById('options-plugins-search-clear');
    if (searchInput) searchInput.value = '';
    if (clearBtn) clearBtn.classList.add('hidden');

    listContainer.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 20px;">Carregando plugins...</div>';

    try {
        const response = await fetch(getApiUrl('get_plugins') + '?action=get_plugins');
        const data = await response.json();

        if (!data.success) {
            listContainer.innerHTML = `<div style="text-align: center; color: var(--accent-error); padding: 20px;">Erro ao carregar plugins: ${escapeHTML(data.message || 'Erro desconhecido.')}</div>`;
            return;
        }
        if (!data.plugins || data.plugins.length === 0) {
            listContainer.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 20px;">Nenhum plugin instalado.</div>';
            return;
        }

        listContainer.innerHTML = '';
        data.plugins.forEach(plugin => {
            const item = document.createElement('div');
            item.className = 'plugin-item';
            item.dataset.search = normalizePluginSearchText([
                plugin.name,
                plugin.folder,
                plugin.description,
                plugin.creator,
                plugin.notes
            ].filter(Boolean).join(' '));
            const optionsPage = plugin.active && window.KodeWeb ? KodeWeb._optionPage(plugin.folder) : null;
            const missing = (plugin.missing || []).length
                ? `<div class="plugin-item-missing">Falta no servidor: ${escapeHTML(plugin.missing.join(', '))}</div>` : '';
            const notes = plugin.notes ? `<div class="plugin-item-notes">${escapeHTML(plugin.notes)}</div>` : '';
            item.innerHTML = `
                <label class="plugin-item-head">
                    <input type="checkbox" class="plugin-status-checkbox" data-folder="${escapeHTML(plugin.folder)}" ${plugin.active ? 'checked' : ''}>
                    <span class="plugin-item-icon">${plugin.icon_image ? `<img src="${escapeHTML(plugin.icon_image)}" alt="">` : escapeHTML(plugin.icon || '🧩')}</span>
                    <span class="plugin-item-text">
                        <span class="plugin-item-title">
                            <strong>${escapeHTML(plugin.name || plugin.folder)}</strong>
                            <span class="plugin-item-version">v${escapeHTML(plugin.version || '1.0.0')}</span>
                        </span>
                        <span class="plugin-item-desc">${escapeHTML(plugin.description || 'Sem descrição.').replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`)}</span>
                        ${plugin.creator ? `<span class="plugin-item-creator">Criado por: ${escapeHTML(plugin.creator)}</span>` : ''}
                    </span>
                </label>
                ${missing}${notes}
                ${optionsPage ? '<button type="button" class="btn btn-sm plugin-item-config-btn">⚙️ Configurar</button><div class="plugin-item-config hidden"></div>' : ''}
            `;
            if (optionsPage) {
                const btn = item.querySelector('.plugin-item-config-btn');
                const box = item.querySelector('.plugin-item-config');
                btn.addEventListener('click', () => {
                    const opening = box.classList.contains('hidden');
                    box.classList.toggle('hidden', !opening);
                    btn.classList.toggle('active', opening);
                    if (!opening) return;
                    const save = async (values) => {
                        try {
                            await KodeWeb.saveSettings(plugin.folder, values);
                            showToast('Configurações de ' + (plugin.name || plugin.folder) + ' salvas.', 'success');
                            optionsPage(box, KodeWeb.settings(plugin.folder), save);
                        } catch (err) {
                            showToast('Erro ao salvar: ' + err.message, 'error');
                        }
                    };
                    optionsPage(box, KodeWeb.settings(plugin.folder), save);
                });
            }
            listContainer.appendChild(item);
        });

        const emptyEl = document.createElement('div');
        emptyEl.id = 'options-plugins-empty';
        emptyEl.className = 'options-plugins-empty hidden';
        emptyEl.textContent = 'Nenhum plugin encontrado.';
        listContainer.appendChild(emptyEl);

        if (searchInput && searchInput.value.trim()) {
            filterPluginsList();
        }
    } catch (err) {
        listContainer.innerHTML = `<div style="text-align: center; color: var(--accent-error); padding: 20px;">Erro de conexão ao buscar plugins.</div>`;
    }
}

function normalizePluginSearchText(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function filterPluginsList() {
    const searchInput = document.getElementById('options-plugins-search');
    const clearBtn = document.getElementById('options-plugins-search-clear');
    const listContainer = document.getElementById('options-plugins-list');
    if (!searchInput || !listContainer) return;

    const rawQuery = searchInput.value;
    if (clearBtn) clearBtn.classList.toggle('hidden', rawQuery.length === 0);

    const terms = normalizePluginSearchText(rawQuery).trim().split(/\s+/).filter(Boolean);
    const items = listContainer.querySelectorAll('.plugin-item');
    let visibleCount = 0;

    items.forEach(item => {
        const haystack = item.dataset.search || '';
        const matches = terms.length === 0 || terms.every(term => haystack.includes(term));
        item.classList.toggle('hidden', !matches);
        if (matches) visibleCount++;
    });

    const emptyEl = document.getElementById('options-plugins-empty');
    if (emptyEl) {
        const showEmpty = items.length > 0 && visibleCount === 0;
        emptyEl.classList.toggle('hidden', !showEmpty);
        if (showEmpty) {
            emptyEl.textContent = `Nenhum plugin encontrado para "${rawQuery.trim()}".`;
        }
    }
}

function clearPluginsSearch() {
    const searchInput = document.getElementById('options-plugins-search');
    if (!searchInput) return;
    searchInput.value = '';
    filterPluginsList();
    searchInput.focus();
}

async function savePluginsConfig() {
    const listContainer = document.getElementById('options-plugins-list');
    if (!listContainer) return;

    const checkboxes = listContainer.querySelectorAll('.plugin-status-checkbox');
    const activePlugins = [];
    checkboxes.forEach(cb => {
        if (cb.checked) {
            activePlugins.push(cb.getAttribute('data-folder'));
        }
    });

    try {
        const formData = new FormData();
        formData.append('action', 'save_plugins');
        formData.append('active_plugins', JSON.stringify(activePlugins));

        const response = await fetch(getApiUrl('save_plugins'), { method: 'POST', body: formData });
        const data = await response.json();

        if (data.success) {
            showToast("Plugins salvos com sucesso. Recarregando a página...", "success");
            closeModal('modal-options');
            setTimeout(() => {
                window.location.reload();
            }, 1500);
        } else {
            showToast("Erro ao salvar plugins: " + (data.message || 'Erro desconhecido.'), "error");
        }
    } catch (err) {
        showToast("Erro ao atualizar plugins.", "error");
    }
}
