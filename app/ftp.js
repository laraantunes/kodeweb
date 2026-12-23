// FTP Explorer & Modal Logic
// ==========================================

window.activeFtpConnId = null;
const ftpSelection = new Map(); // path -> { path, name, isDir }
let ftpLastAnchorPath = null;
let ftpDragAndDropInitialized = false;

function getVisibleFtpRows() {
    const root = document.getElementById("ftp-tree-root");
    if (!root) return [];
    return Array.from(root.querySelectorAll("li.tree-row")).filter(row => row.offsetParent !== null);
}

function syncFtpSelectionUI() {
    const root = document.getElementById("ftp-tree-root");
    if (root) {
        root.classList.toggle("ftp-has-selection", ftpSelection.size > 0);
        root.querySelectorAll("li.tree-row").forEach(row => {
            const selected = ftpSelection.has(row.dataset.path);
            row.classList.toggle("ftp-selected", selected);
            const cb = row.querySelector(".ftp-select-cb");
            if (cb) cb.checked = selected;
        });
    }

    const bar = document.getElementById("ftp-selection-bar");
    const countEl = document.getElementById("ftp-selection-count");
    const openBtn = document.getElementById("ftp-open-selected-btn");
    if (!bar) return;

    if (ftpSelection.size === 0) {
        bar.classList.add("hidden");
        return;
    }

    bar.classList.remove("hidden");
    if (countEl) {
        countEl.textContent = ftpSelection.size === 1
            ? "1 selecionado"
            : `${ftpSelection.size} selecionados`;
    }
    if (openBtn) {
        const hasFiles = Array.from(ftpSelection.values()).some(it => !it.isDir);
        openBtn.style.display = hasFiles ? "" : "none";
    }
}

function clearFtpSelection() {
    ftpSelection.clear();
    ftpLastAnchorPath = null;
    syncFtpSelectionUI();
}

function toggleFtpItemSelection(item) {
    if (ftpSelection.has(item.path)) {
        ftpSelection.delete(item.path);
    } else {
        ftpSelection.set(item.path, { path: item.path, name: item.name, isDir: !!item.isDir });
    }
    ftpLastAnchorPath = item.path;
    syncFtpSelectionUI();
}

function selectFtpRangeTo(targetPath, additive = true) {
    const rows = getVisibleFtpRows();
    const targetIdx = rows.findIndex(r => r.dataset.path === targetPath);
    if (targetIdx === -1) return;

    let anchorIdx = ftpLastAnchorPath ? rows.findIndex(r => r.dataset.path === ftpLastAnchorPath) : -1;
    if (anchorIdx === -1) anchorIdx = targetIdx;

    if (!additive) ftpSelection.clear();
    const start = Math.min(anchorIdx, targetIdx);
    const end = Math.max(anchorIdx, targetIdx);
    for (let i = start; i <= end; i++) {
        const r = rows[i];
        ftpSelection.set(r.dataset.path, {
            path: r.dataset.path,
            name: r.dataset.name || r.dataset.path.split("/").pop(),
            isDir: r.dataset.isdir === "true"
        });
    }
    ftpLastAnchorPath = targetPath;
    syncFtpSelectionUI();
}

function selectAllVisibleFtpItems() {
    const rows = getVisibleFtpRows();
    rows.forEach(r => {
        ftpSelection.set(r.dataset.path, {
            path: r.dataset.path,
            name: r.dataset.name || r.dataset.path.split("/").pop(),
            isDir: r.dataset.isdir === "true"
        });
    });
    syncFtpSelectionUI();
}

function dedupeFtpItems(items) {
    const sorted = items.slice().sort((a, b) => a.path.length - b.path.length);
    const dirs = [];
    const out = [];
    for (const it of sorted) {
        const norm = "/" + String(it.path).replace(/^\/+|\/+$/g, "");
        if (dirs.some(d => norm.startsWith(d + "/"))) continue;
        if (it.isDir) dirs.push(norm);
        out.push(it);
    }
    return out;
}

function initFtpModal() {
    const btn = document.getElementById("ftp-connections-btn");
    if (btn) {
        btn.addEventListener("click", () => {
            document.getElementById("modal-ftp-connection").classList.add("active");
            loadFtpConnections();
            switchFtpModalTab("list");
        });
    }

    const form = document.getElementById("form-ftp-connection");
    if (form) {
        form.addEventListener("submit", (e) => {
            e.preventDefault();
            saveFtpConnection();
        });
    }
}

function switchFtpModalTab(tabId, reset = false) {
    const listBtn = document.getElementById("ftp-tab-list-btn");
    const formBtn = document.getElementById("ftp-tab-form-btn");
    const listView = document.getElementById("ftp-modal-list-view");
    const formView = document.getElementById("ftp-modal-form-view");
    
    if (tabId === "list") {
        listBtn.classList.add("active");
        formBtn.classList.remove("active");
        listView.classList.remove("hidden");
        formView.classList.add("hidden");
        loadFtpConnections();
    } else {
        formBtn.classList.add("active");
        listBtn.classList.remove("active");
        formView.classList.remove("hidden");
        listView.classList.add("hidden");
        if (reset) {
            document.getElementById("form-ftp-connection").reset();
            document.getElementById("ftp-conn-id").value = "";
            document.getElementById("ftp-port").placeholder = "21";
        }
    }
}

// The form's "protocol" joins two saved fields: protocol (ftp/sftp) and encryption (tls/none).
function ftpFormProtocol(conn) {
    if (conn.protocol === 'sftp') return 'sftp';
    return conn.encryption === 'none' ? 'ftp' : 'ftps';
}

function appendFtpProtocol(formData) {
    const value = document.getElementById("ftp-protocol").value;
    formData.append("protocol", value === 'sftp' ? 'sftp' : 'ftp');
    if (value !== 'sftp') formData.append("encryption", value === 'ftps' ? 'tls' : 'none');
}

async function loadFtpConnections() {
    const ul = document.getElementById("ftp-connections-list");
    ul.innerHTML = '<li style="color:var(--text-muted); font-size:12px; text-align:center; padding:15px;">Carregando conexões...</li>';
    
    try {
        const formData = new FormData();
        formData.append("action", "ftp_connections_list");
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
                <div class="db-conn-meta">${conn.protocol === 'sftp' ? 'sftp://' : conn.encryption === 'tls' ? 'ftps://' : conn.encryption === 'none' ? 'ftp://' : ''}${escapeHTML(conn.username)}@${escapeHTML(conn.host)}:${escapeHTML(String(conn.port || (conn.protocol === 'sftp' ? 22 : 21)))}</div>
            `;
            li.appendChild(infoDiv);
            
            const actionsDiv = document.createElement("div");
            actionsDiv.className = "db-conn-actions";
            
            const connectBtn = document.createElement("button");
            connectBtn.className = "action-icon-btn";
            connectBtn.innerHTML = "🛜 Conectar";
            connectBtn.addEventListener("click", () => openFtpExplorer(conn.id, conn.name));
            actionsDiv.appendChild(connectBtn);
            
            const editBtn = document.createElement("button");
            editBtn.className = "action-icon-btn";
            editBtn.innerHTML = "✏️";
            editBtn.addEventListener("click", () => {
                switchFtpModalTab("form");
                document.getElementById("ftp-conn-id").value = conn.id;
                document.getElementById("ftp-conn-name").value = conn.name;
                document.getElementById("ftp-host").value = conn.host;
                document.getElementById("ftp-protocol").value = ftpFormProtocol(conn);
                document.getElementById("ftp-port").placeholder = conn.protocol === 'sftp' ? '22' : '21';
                document.getElementById("ftp-port").value = conn.port || "";
                document.getElementById("ftp-username").value = conn.username;
                document.getElementById("ftp-password").value = conn.has_password ? "********" : "";
            });
            actionsDiv.appendChild(editBtn);
            
            const deleteBtn = document.createElement("button");
            deleteBtn.className = "action-icon-btn danger";
            deleteBtn.innerHTML = "❌";
            deleteBtn.addEventListener("click", () => deleteFtpConnection(conn.id));
            actionsDiv.appendChild(deleteBtn);
            
            li.appendChild(actionsDiv);
            ul.appendChild(li);
        });
    } catch (e) {
        ul.innerHTML = '<li style="color:var(--accent-danger); font-size:12px; text-align:center; padding:15px;">Erro ao carregar conexões.</li>';
    }
}

async function saveFtpConnection() {
    const id = document.getElementById("ftp-conn-id").value;
    const name = document.getElementById("ftp-conn-name").value;
    const host = document.getElementById("ftp-host").value;
    const port = document.getElementById("ftp-port").value;
    const username = document.getElementById("ftp-username").value;
    const password = document.getElementById("ftp-password").value;
    
    const formData = new FormData();
    formData.append("action", "ftp_connection_save");
    formData.append("id", id);
    appendFtpProtocol(formData);
    formData.append("name", name);
    formData.append("host", host);
    formData.append("port", port);
    formData.append("username", username);
    formData.append("password", password);
    
    try {
        const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await res.json();
        
        if (data.success) {
            showToast("Conexão FTP salva com sucesso", "success");
            document.getElementById("form-ftp-connection").reset();
            document.getElementById("ftp-conn-id").value = "";
            switchFtpModalTab("list");
            if (window.KodeWeb) KodeWeb.emit('ftp:connectionsChanged');
        } else {
            showToast(data.message, "error");
        }
    } catch (e) {
        showToast("Erro ao salvar conexão", "error");
    }
}

async function testFtpConnection() {
    const host = document.getElementById("ftp-host").value;
    const port = document.getElementById("ftp-port").value;
    const username = document.getElementById("ftp-username").value;
    const password = document.getElementById("ftp-password").value;
    
    if (!host) {
        showToast("Preencha o Host.", "error");
        return;
    }
    
    showToast("Testando conexão...", "info");
    
    const formData = new FormData();
    formData.append("action", "ftp_test");
    appendFtpProtocol(formData);
    formData.append("id", document.getElementById("ftp-conn-id").value);
    formData.append("host", host);
    formData.append("port", port);
    formData.append("username", username);
    formData.append("password", password);
    
    try {
        const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await res.json();
        if (data.success) {
            showToast("Conexão estabelecida com sucesso!", "success");
        } else {
            showToast(data.message, "error");
        }
    } catch (e) {
        showToast("Erro de comunicação", "error");
    }
}

async function deleteFtpConnection(id) {
    showConfirm("Tem certeza que deseja excluir esta conexão FTP?", async () => {
        const formData = new FormData();
        formData.append("action", "ftp_connection_delete");
        formData.append("id", id);
        
        try {
            const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
            const data = await res.json();
            if (data.success) {
                showToast("Excluído.", "success");
                loadFtpConnections();
                if (window.KodeWeb) KodeWeb.emit('ftp:connectionsChanged');
            } else {
                showToast(data.message, "error");
            }
        } catch (e) {}
    });
}

function openFtpExplorer(connId, name) {
    closeModal("modal-ftp-connection");
    
    const tabPath = `ftp_explorer_${connId}`;
    
    if (!state.openTabs[tabPath]) {
        state.openTabs[tabPath] = {
            path: tabPath,
            name: `🛜 ${name}`,
            isSpecial: true,
            isDirty: false
        };
        createTabUI(tabPath, `🛜 ${name}`);
    }
    
    activateTab(tabPath);
    
    document.getElementById("ftp-explorer-container").classList.remove("hidden");
    document.getElementById("ftp-explorer-title").innerHTML = `<span style="font-size: 20px;">🌐</span> ${escapeHTML(name)}`;
    
    window.activeFtpConnId = connId;
    clearFtpSelection();
    loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
    initFtpDragAndDrop();
}

async function loadFtpTree(connId, path, parentElement) {
    parentElement.innerHTML = '<li style="color:var(--text-muted); font-size:12px; padding: 10px;">Carregando...</li>';
    
    try {
        const formData = new FormData();
        formData.append("action", "ftp_list");
        formData.append("connection_id", connId);
        formData.append("path", path);
        
        const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await res.json();
        
        if (!data.success) throw new Error(data.message);
        
        parentElement.innerHTML = "";
        if (!data.items || data.items.length === 0) {
            parentElement.innerHTML = '<li style="color:var(--text-muted); font-size:12px; padding: 10px;">Vazio</li>';
            return;
        }
        
        data.items.forEach(item => {
            const li = document.createElement("li");
            li.className = "tree-row";
            li.dataset.path = item.path;
            li.dataset.name = item.name;
            li.dataset.isdir = item.is_dir ? "true" : "false";
            
            li.draggable = true;
            li.addEventListener("dragstart", (e) => {
                if (ftpSelection.size > 1 && ftpSelection.has(item.path)) {
                    const urls = dedupeFtpItems(Array.from(ftpSelection.values()))
                        .map(it => `ftp://${connId}${it.path}`);
                    e.dataTransfer.setData("application/x-kodeweb-ftp-items", JSON.stringify(urls));
                    e.dataTransfer.setData("text/plain", urls.join("\n"));
                } else {
                    e.dataTransfer.setData("text/plain", `ftp://${connId}${item.path}`);
                }
                e.dataTransfer.effectAllowed = "copyMove";
            });
            
            const indent = path.split("/").length;
            li.style.paddingLeft = (indent * 12) + "px";
            
            const isExpanded = state.expandedFolders.has(`ftp://${connId}${item.path}`);
            
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.className = "ftp-select-cb";
            checkbox.title = "Selecionar item";
            checkbox.checked = ftpSelection.has(item.path);
            checkbox.addEventListener("click", (e) => {
                e.stopPropagation();
                if (e.shiftKey && ftpLastAnchorPath) {
                    selectFtpRangeTo(item.path, true);
                } else {
                    toggleFtpItemSelection({ path: item.path, name: item.name, isDir: !!item.is_dir });
                }
            });
            
            let iconHtml = "";
            if (item.is_dir) {
                const arrow = isExpanded ? "▼" : "▶";
                iconHtml = `<span class="tree-icon arrow-icon">${arrow}</span><span class="tree-icon folder-icon">📁</span>`;
            } else {
                iconHtml = '<span class="tree-icon arrow-icon" style="opacity: 0;">▶</span><span class="tree-icon file-icon">📄</span>';
            }
            
            li.innerHTML = `${iconHtml}<span class="tree-label">${escapeHTML(item.name)}</span>`;
            li.insertBefore(checkbox, li.firstChild);
            if (ftpSelection.has(item.path)) li.classList.add("ftp-selected");
            parentElement.appendChild(li);
            
            let subUl = null;
            if (item.is_dir) {
                subUl = document.createElement("ul");
                subUl.className = "file-tree hidden";
                if (isExpanded) subUl.classList.remove("hidden");
                parentElement.appendChild(subUl);
                
                li.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        toggleFtpItemSelection({ path: item.path, name: item.name, isDir: true });
                        return;
                    }
                    if (e.shiftKey) {
                        e.preventDefault();
                        if (ftpLastAnchorPath) selectFtpRangeTo(item.path, true);
                        else toggleFtpItemSelection({ path: item.path, name: item.name, isDir: true });
                        return;
                    }
                    ftpLastAnchorPath = item.path;
                    toggleFtpTree(li, subUl, connId);
                });
                
                if (isExpanded) {
                    loadFtpTree(connId, item.path, subUl);
                }
                
                li.addEventListener("dragover", (e) => { e.preventDefault(); li.classList.add("drag-over"); });
                li.addEventListener("dragleave", () => li.classList.remove("drag-over"));
                li.addEventListener("drop", (e) => handleFtpDrop(e, connId, item.path, li));
            } else {
                li.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        toggleFtpItemSelection({ path: item.path, name: item.name, isDir: false });
                        return;
                    }
                    if (e.shiftKey) {
                        e.preventDefault();
                        if (ftpLastAnchorPath) selectFtpRangeTo(item.path, true);
                        else toggleFtpItemSelection({ path: item.path, name: item.name, isDir: false });
                        return;
                    }
                    ftpLastAnchorPath = item.path;
                    openFile(`ftp://${connId}${item.path}`, item.name);
                });
            }
            
            const contextMenuBtn = document.createElement('span');
            contextMenuBtn.className = 'tree-context-menu-btn';
            contextMenuBtn.textContent = '⋮';
            contextMenuBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                showFtpContextMenu(e, connId, item.path, item.name, item.is_dir);
            });
            li.appendChild(contextMenuBtn);
            
            li.addEventListener("contextmenu", (e) => {
                e.preventDefault();
                e.stopPropagation();
                showFtpContextMenu(e, connId, item.path, item.name, item.is_dir);
            });
        });
        syncFtpSelectionUI();
    } catch (e) {
        parentElement.innerHTML = `<li style="color:var(--accent-danger); font-size:12px; padding: 10px;">Erro: ${escapeHTML(e.message)}</li>`;
    }
}

function toggleFtpTree(row, subUl, connId) {
    const arrow = row.querySelector(".arrow-icon");
    const path = `ftp://${connId}${row.dataset.path}`;
    if (subUl.classList.contains("hidden")) {
        subUl.classList.remove("hidden");
        arrow.textContent = "▼";
        state.expandedFolders.add(path);
        loadFtpTree(connId, row.dataset.path, subUl);
    } else {
        subUl.classList.add("hidden");
        arrow.textContent = "▶";
        state.expandedFolders.delete(path);
    }
}

function showFtpContextMenu(e, connId, path, name, isDir) {
    let menu = document.getElementById("tree-context-menu");
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'tree-context-menu';
        menu.className = 'tree-context-menu';
        menu.innerHTML = `
            <div class="tree-context-menu-item" id="ctx-open" style="display: none;">👁️ Abrir</div>
            <div class="tree-context-menu-item" id="ctx-new-file" style="display: none;">📄+ Novo Arquivo</div>
            <div class="tree-context-menu-item" id="ctx-new-folder" style="display: none;">📁+ Nova Pasta</div>
            <div class="tree-context-menu-item" id="ctx-upload" style="display: none;">📤 Carregar arquivos</div>
            <div class="tree-context-menu-item" id="ctx-rename">✏️ Renomear</div>
            <div class="tree-context-menu-item danger" id="ctx-delete">❌ Excluir</div>
        `;
        document.body.appendChild(menu);
        
        window.addEventListener('click', (event) => {
            if (event.target !== menu && !menu.contains(event.target) && !event.target.classList.contains('tree-context-menu-btn')) {
                menu.classList.remove('active');
            }
        }, true);
        window.addEventListener('contextmenu', (event) => {
            if (event.target !== menu && !menu.contains(event.target)) {
                menu.classList.remove('active');
            }
        }, true);
    }
    
    // Ensure FTP-specific download item exists on shared menu
    let downloadItem = document.getElementById("ctx-download");
    if (!downloadItem) {
        downloadItem = document.createElement("div");
        downloadItem.className = "tree-context-menu-item";
        downloadItem.id = "ctx-download";
        downloadItem.style.display = "none";
        downloadItem.textContent = "📥 Baixar para o workspace";
        const renameEl = document.getElementById("ctx-rename");
        if (renameEl) menu.insertBefore(downloadItem, renameEl);
        else menu.appendChild(downloadItem);
    }

    // Hide local-tree-only items if they exist in the shared context menu
    ["ctx-compare-select", "ctx-compare-with", "ctx-compare-active", "ctx-copy-path"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = "none";
    });
    const pluginBox = document.getElementById("ctx-plugin-items");
    if (pluginBox) pluginBox.innerHTML = "";

    const uploadItem = document.getElementById("ctx-upload");
    const openItem = document.getElementById("ctx-open");
    const newFileItem = document.getElementById("ctx-new-file");
    const newFolderItem = document.getElementById("ctx-new-folder");
    const renameItem = document.getElementById("ctx-rename");
    const deleteItem = document.getElementById("ctx-delete");

    const isMulti = ftpSelection.size > 1 && ftpSelection.has(path);

    if (isMulti) {
        const selectedFiles = Array.from(ftpSelection.values()).filter(it => !it.isDir);
        uploadItem.style.display = "none";
        newFileItem.style.display = "none";
        newFolderItem.style.display = "none";
        renameItem.style.display = "none";

        if (selectedFiles.length > 0) {
            openItem.style.display = "flex";
            openItem.textContent = `👁️ Abrir selecionados (${selectedFiles.length})`;
            openItem.onclick = () => {
                menu.classList.remove("active");
                ftpOpenSelectedFiles(connId);
            };
        } else {
            openItem.style.display = "none";
        }

        downloadItem.style.display = "flex";
        downloadItem.textContent = `📥 Baixar selecionados (${ftpSelection.size})`;
        downloadItem.onclick = () => {
            menu.classList.remove("active");
            ftpDownloadSelected(connId);
        };

        deleteItem.style.display = "flex";
        deleteItem.textContent = `❌ Excluir selecionados (${ftpSelection.size})`;
        deleteItem.onclick = () => {
            menu.classList.remove("active");
            ftpDeleteSelected(connId);
        };
    } else {
        openItem.textContent = "👁️ Abrir";
        downloadItem.textContent = "📥 Baixar para o workspace";
        renameItem.style.display = "flex";
        renameItem.textContent = "✏️ Renomear";
        deleteItem.style.display = "flex";
        deleteItem.textContent = "❌ Excluir";

        if (isDir) {
            uploadItem.style.display = "flex";
            newFileItem.style.display = "flex";
            newFolderItem.style.display = "flex";
            openItem.style.display = "none";
            
            uploadItem.onclick = () => {
                menu.classList.remove("active");
                document.getElementById("upload-target-path").value = `ftp://${connId}${path}`;
                document.getElementById("modal-upload").classList.add("active");
            };
            newFileItem.onclick = () => {
                menu.classList.remove("active");
                ftpNewFile(connId, path);
            };
            newFolderItem.onclick = () => {
                menu.classList.remove("active");
                ftpNewFolder(connId, path);
            };
        } else {
            uploadItem.style.display = "none";
            newFileItem.style.display = "none";
            newFolderItem.style.display = "none";
            openItem.style.display = "flex";
            
            openItem.onclick = () => {
                menu.classList.remove("active");
                ftpOpenFile(connId, path, name);
            };
        }

        downloadItem.style.display = "flex";
        downloadItem.onclick = () => {
            menu.classList.remove("active");
            showPrompt("Baixar para o workspace", "Pasta de destino no workspace (/ = raiz):", "/", (dest) => {
                if (dest === null) return;
                transferFtpToLocal(`ftp://${connId}${path}`, dest.trim() || "/");
            });
        };

        renameItem.onclick = () => {
            menu.classList.remove("active");
            showPrompt("Renomear no FTP", "Novo nome:", name, (newName) => {
                if (newName && newName !== name) {
                    const parts = path.split("/");
                    parts.pop();
                    const newPath = parts.join("/") + "/" + newName;
                    const formData = new FormData();
                    formData.append("action", "ftp_rename");
                    formData.append("connection_id", connId);
                    formData.append("old_path", path);
                    formData.append("new_path", newPath);
                    
                    fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData })
                    .then(r => r.json())
                    .then(data => {
                        if (data.success) {
                            showToast("Renomeado com sucesso", "success");
                            clearFtpSelection();
                            loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
                        } else showToast(data.message, "error");
                    });
                }
            });
        };
        
        deleteItem.onclick = () => {
            menu.classList.remove("active");
            showConfirm(`Deseja deletar ${name} do FTP?`, () => {
                const formData = new FormData();
                formData.append("action", "ftp_delete");
                formData.append("connection_id", connId);
                formData.append("path", path);
                formData.append("is_dir", isDir);
                
                fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData })
                .then(r => r.json())
                .then(data => {
                    if (data.success) {
                        showToast("Deletado", "success");
                        ftpSelection.delete(path);
                        syncFtpSelectionUI();
                        loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
                    } else showToast(data.message, "error");
                });
            });
        };
    }

    menu.classList.add("active");
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
        menu.style.left = `${Math.max(8, e.clientX - rect.width)}px`;
    }
    if (rect.bottom > window.innerHeight) {
        menu.style.top = `${Math.max(8, e.clientY - rect.height)}px`;
    }
}

async function handleFtpDrop(e, connId, targetPath, highlightElement) {
    e.preventDefault();
    e.stopPropagation();
    if (highlightElement) highlightElement.classList.remove("drag-over");
    document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    
    const localPathStr = e.dataTransfer.getData("text/plain");
    if (localPathStr && !localPathStr.startsWith("ftp://")) {
        showToast("Iniciando transferência...", "info");
        transferLocalToFtp(localPathStr, connId, targetPath);
    } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        uploadFilesToFtp(e.dataTransfer.files, connId, targetPath);
    }
}

function initFtpDragAndDrop() {
    if (ftpDragAndDropInitialized) return;
    ftpDragAndDropInitialized = true;
    const root = document.getElementById("ftp-explorer-container");
    root.addEventListener("dragover", (e) => { e.preventDefault(); });
    root.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.target === root || e.target.id === "ftp-drop-zone" || e.target.id === "ftp-tree-root") {
            handleFtpDrop(e, window.activeFtpConnId, "/", null);
        }
    });
}

function initFtpToolbar() {
    document.getElementById('ftp-new-file-btn').addEventListener('click', () => {
        if (!window.activeFtpConnId) return;
        ftpNewFile(window.activeFtpConnId, "/");
    });
    document.getElementById('ftp-new-folder-btn').addEventListener('click', () => {
        if (!window.activeFtpConnId) return;
        ftpNewFolder(window.activeFtpConnId, "/");
    });
    document.getElementById('ftp-refresh-btn').addEventListener('click', () => {
        if (!window.activeFtpConnId) return;
        clearFtpSelection();
        loadFtpTree(window.activeFtpConnId, "/", document.getElementById("ftp-tree-root"));
    });

    const selectAllBtn = document.getElementById('ftp-select-all-btn');
    if (selectAllBtn) selectAllBtn.addEventListener('click', selectAllVisibleFtpItems);

    const openSelBtn = document.getElementById('ftp-open-selected-btn');
    if (openSelBtn) openSelBtn.addEventListener('click', () => {
        if (!window.activeFtpConnId) return;
        ftpOpenSelectedFiles(window.activeFtpConnId);
    });

    const downloadSelBtn = document.getElementById('ftp-download-selected-btn');
    if (downloadSelBtn) downloadSelBtn.addEventListener('click', () => {
        if (!window.activeFtpConnId) return;
        ftpDownloadSelected(window.activeFtpConnId);
    });

    const deleteSelBtn = document.getElementById('ftp-delete-selected-btn');
    if (deleteSelBtn) deleteSelBtn.addEventListener('click', () => {
        if (!window.activeFtpConnId) return;
        ftpDeleteSelected(window.activeFtpConnId);
    });

    const clearSelBtn = document.getElementById('ftp-clear-selection-btn');
    if (clearSelBtn) clearSelBtn.addEventListener('click', clearFtpSelection);

    document.addEventListener('keydown', (e) => {
        const container = document.getElementById('ftp-explorer-container');
        if (!container || container.classList.contains('hidden')) return;
        if (document.querySelector('.modal.active, .modal-overlay.active')) return;
        const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') {
            if (!(document.activeElement && document.activeElement.classList.contains('ftp-select-cb'))) return;
        }
        if (e.key === 'Escape' && ftpSelection.size > 0) {
            e.preventDefault();
            clearFtpSelection();
        } else if (e.key === 'Delete' && ftpSelection.size > 0 && window.activeFtpConnId) {
            e.preventDefault();
            ftpDeleteSelected(window.activeFtpConnId);
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
            e.preventDefault();
            selectAllVisibleFtpItems();
        }
    });
}

function ftpOpenSelectedFiles(connId) {
    const files = Array.from(ftpSelection.values()).filter(it => !it.isDir);
    if (!files.length) {
        showToast("Nenhum arquivo selecionado para abrir.", "info");
        return;
    }
    files.forEach(f => ftpOpenFile(connId, f.path, f.name));
}

function ftpDownloadSelected(connId) {
    if (ftpSelection.size === 0) return;
    const items = dedupeFtpItems(Array.from(ftpSelection.values()));
    const urls = items.map(it => `ftp://${connId}${it.path}`);
    showPrompt(
        `Baixar ${items.length} ${items.length === 1 ? 'item' : 'itens'} para o workspace`,
        "Pasta de destino no workspace (/ = raiz):",
        "/",
        (dest) => {
            if (dest === null) return;
            transferMultipleFtpToLocal(urls, dest.trim() || "/");
        }
    );
}

function ftpDeleteSelected(connId) {
    if (ftpSelection.size === 0) return;
    const items = dedupeFtpItems(Array.from(ftpSelection.values()));
    const count = items.length;
    showConfirm(`Deseja deletar ${count} ${count === 1 ? 'item selecionado' : 'itens selecionados'} do FTP?`, async () => {
        const formData = new FormData();
        formData.append("action", "ftp_delete_batch");
        formData.append("connection_id", connId);
        formData.append("items", JSON.stringify(items.map(it => ({ path: it.path, is_dir: it.isDir }))));

        try {
            const res = await fetch(getApiUrl('ftp_delete_batch'), { method: 'POST', body: formData });
            const data = await res.json();
            if (data.success) {
                const errs = (data.errors || []).length;
                if (errs > 0) {
                    showToast(`${data.deleted} excluído(s), ${errs} falha(s).`, "error");
                } else {
                    showToast(`${data.deleted} ${data.deleted === 1 ? 'item excluído' : 'itens excluídos'}.`, "success");
                }
                clearFtpSelection();
                loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
            } else {
                showToast(data.message || "Erro ao excluir itens.", "error");
            }
        } catch (err) {
            showToast("Erro ao excluir itens: " + err.message, "error");
        }
    });
}

function ftpNewFile(connId, basePath) {
    showPrompt("Novo Arquivo no FTP", "Nome do arquivo:", "", (fileName) => {
        if (fileName) {
            const targetPath = (basePath === "/" ? "" : basePath) + "/" + fileName;
            const formData = new FormData();
            formData.append("action", "ftp_file_save");
            formData.append("connection_id", connId);
            formData.append("path", targetPath);
            formData.append("content", "");
            
            fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData })
            .then(r => r.json())
            .then(data => {
                if (data.success) {
                    showToast("Arquivo criado", "success");
                    loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
                } else showToast(data.message, "error");
            });
        }
    });
}

function ftpNewFolder(connId, basePath) {
    showPrompt("Nova Pasta no FTP", "Nome da pasta:", "", (folderName) => {
        if (folderName) {
            const targetPath = (basePath === "/" ? "" : basePath) + "/" + folderName;
            const formData = new FormData();
            formData.append("action", "ftp_mkdir");
            formData.append("connection_id", connId);
            formData.append("path", targetPath);
            
            fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData })
            .then(r => r.json())
            .then(data => {
                if (data.success) {
                    showToast("Pasta criada", "success");
                    loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
                } else showToast(data.message, "error");
            });
        }
    });
}

function ftpOpenFile(connId, path, name) {
    const normalizedPath = path.startsWith('/') ? path : '/' + path;
    openFile(`ftp://${connId}${normalizedPath}`, name);
}

async function transferLocalToFtp(localPathStr, connId, targetDir) {
    try {
        const formData = new FormData();
        formData.append("action", "files_list_recursive");
        formData.append("dir", localPathStr);
        
        const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await res.json();
        
        if (!data.success) throw new Error(data.message);
        
        const filesToTransfer = data.files;
        if (filesToTransfer.length === 0) {
            showToast("Nenhum arquivo para transferir.", "info");
            return;
        }
        
        let successCount = 0;
        let errorCount = 0;
        let processedCount = 0;
        const totalFiles = filesToTransfer.length;
        
        const progressContainer = document.getElementById("upload-progress-container");
        document.getElementById("modal-upload").classList.add("active");
        progressContainer.innerHTML = `<h4 style="margin-bottom:10px;">Transferindo ${totalFiles} arquivos para o FTP...</h4>
                                       <div id="batch-progress" style="margin-bottom: 10px; font-weight: bold;">Preparando lotes...</div>`;
        const batchProgressEl = document.getElementById("batch-progress");

        const localPathSegments = localPathStr.replace(/\\/g, "/").split("/");
        localPathSegments.pop();
        const localParentDir = localPathSegments.join("/");

        // Batch files into chunks of 100
        const batchSize = 100;
        for (let i = 0; i < totalFiles; i += batchSize) {
            const batch = filesToTransfer.slice(i, i + batchSize);
            const batchPayload = [];
            
            for (const file of batch) {
                let relPath = file.path.replace(/\\/g, "/");
                
                let finalRelPath = relPath;
                if (localParentDir && relPath.startsWith(localParentDir + "/")) {
                    finalRelPath = relPath.substring(localParentDir.length + 1);
                } else if (localParentDir === "" && relPath.startsWith("/")) {
                    finalRelPath = relPath.substring(1);
                }
                
                let ftpDestPath = (targetDir === "/" ? "" : targetDir) + "/" + finalRelPath;
                ftpDestPath = ftpDestPath.replace(/\/+/g, "/");
                
                batchPayload.push({
                    local_path: file.path,
                    ftp_path: ftpDestPath
                });
            }
            
            batchProgressEl.innerHTML = `Transferindo lote ${Math.floor(i/batchSize) + 1} de ${Math.ceil(totalFiles/batchSize)}... (${processedCount}/${totalFiles})`;
            
            const tfData = new FormData();
            tfData.append("action", "ftp_transfer_batch_local");
            tfData.append("connection_id", connId);
            tfData.append("files", JSON.stringify(batchPayload));
            
            try {
                const trRes = await fetch(getApiUrl(tfData.get('action')), { method: 'POST', body: tfData });
                const trData = await trRes.json();
                if (trData.success && trData.results) {
                    for (const result of trData.results) {
                        if (result.success) successCount++;
                        else errorCount++;
                    }
                } else {
                    errorCount += batch.length;
                }
            } catch (e) {
                errorCount += batch.length;
            }
            
            processedCount += batch.length;
            batchProgressEl.innerHTML = `Processado ${processedCount}/${totalFiles}...`;
        }
        
        showToast(`Transferência concluída: ${successCount} sucesso, ${errorCount} erros.`, successCount > 0 ? "success" : "error");
        loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
        
    } catch (e) {
        showToast("Erro na transferência: " + e.message, "error");
    }
}

async function uploadFilesToFtp(files, connId, targetDir) {
    const formData = new FormData();
    formData.append("action", "ftp_file_upload");
    formData.append("connection_id", connId);
    formData.append("target_dir", targetDir);
    
    for (let i = 0; i < files.length; i++) {
        formData.append("files[]", files[i]);
        if (files[i].webkitRelativePath) {
            formData.append("paths[]", files[i].webkitRelativePath);
        } else {
            formData.append("paths[]", files[i].name);
        }
    }
    
    showToast("Enviando arquivos...", "info");
    fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            showToast(`${data.uploaded} arquivo(s) enviados.`, "success");
            loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
        } else {
            showToast(data.message || "Erro no upload.", "error");
        }
    });
}

document.addEventListener("DOMContentLoaded", () => {
    initFtpModal();
    initFtpToolbar();
});


async function transferFtpToLocal(ftpPathStr, targetDir) {
    return transferMultipleFtpToLocal([ftpPathStr], targetDir);
}

async function transferMultipleFtpToLocal(ftpPathList, targetDir) {
    try {
        const urls = (ftpPathList || []).filter(u => typeof u === 'string' && u.startsWith('ftp://'));
        if (!urls.length) return;

        const allFiles = [];
        let connId = null;

        for (const ftpPathStr of urls) {
            const urlObj = new URL(ftpPathStr);
            connId = urlObj.host;
            let ftpPath = urlObj.pathname;
            if (!ftpPath.startsWith('/')) ftpPath = '/' + ftpPath;

            const formData = new FormData();
            formData.append("action", "ftp_list_recursive");
            formData.append("connection_id", connId);
            formData.append("path", ftpPath);

            const res = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
            const data = await res.json();
            if (!data.success) throw new Error(data.message);

            const files = data.files || [];
            const isFile = Boolean(data.is_file);
            const itemName = ftpPath.split("/").filter(Boolean).pop() || "";

            for (const file of files) {
                const relPath = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
                const fullFtpFilePath = isFile
                    ? ftpPath
                    : (ftpPath.replace(/\/+$/, "") + "/" + relPath).replace(/\/+/g, "/");
                const destRel = isFile ? relPath : (itemName ? `${itemName}/${relPath}` : relPath);
                let localDestPath = (targetDir === "/" || targetDir === "" ? "" : targetDir) + "/" + destRel;
                localDestPath = localDestPath.replace(/\/+/g, "/").replace(/^\/+/, "");

                allFiles.push({
                    ftp_path: fullFtpFilePath,
                    local_path: localDestPath
                });
            }
        }

        if (allFiles.length === 0) {
            showToast("Nenhum arquivo para transferir.", "info");
            return;
        }

        const totalFiles = allFiles.length;
        showToast(`Baixando ${totalFiles} ${totalFiles === 1 ? 'arquivo' : 'arquivos'}...`, "info");

        let successCount = 0;
        let errorCount = 0;
        let processedCount = 0;

        const progressContainer = document.getElementById("upload-progress-container");
        document.getElementById("modal-upload").classList.add("active");
        progressContainer.innerHTML = `<h4 style="margin-bottom:10px;">Baixando ${totalFiles} ${totalFiles === 1 ? 'arquivo' : 'arquivos'} do FTP...</h4>
                                       <div id="batch-progress" style="margin-bottom: 10px; font-weight: bold;">Preparando lotes...</div>`;
        const batchProgressEl = document.getElementById("batch-progress");

        const batchSize = 100;
        for (let i = 0; i < totalFiles; i += batchSize) {
            const batchPayload = allFiles.slice(i, i + batchSize);
            batchProgressEl.innerHTML = `Baixando lote ${Math.floor(i / batchSize) + 1} de ${Math.ceil(totalFiles / batchSize)}... (${processedCount}/${totalFiles})`;

            const tfData = new FormData();
            tfData.append("action", "ftp_transfer_batch_remote");
            tfData.append("connection_id", connId);
            tfData.append("files", JSON.stringify(batchPayload));

            try {
                const trRes = await fetch(getApiUrl(tfData.get('action')), { method: 'POST', body: tfData });
                const trData = await trRes.json();
                if (trData.success && trData.results) {
                    for (const result of trData.results) {
                        if (result.success) successCount++;
                        else errorCount++;
                    }
                } else {
                    errorCount += batchPayload.length;
                }
            } catch (e) {
                errorCount += batchPayload.length;
            }

            processedCount += batchPayload.length;
            batchProgressEl.innerHTML = `Processado ${processedCount}/${totalFiles}...`;
        }

        showToast(`Transferência concluída: ${successCount} sucesso, ${errorCount} erros.`, successCount > 0 ? "success" : "error");
        loadFiles();
        setTimeout(() => closeModal('modal-upload'), 2000);

    } catch (e) {
        showToast("Erro na transferência: " + e.message, "error");
    }
}

