// 5. File Tree Operations
async function loadFiles(path = '', container = document.getElementById('file-tree-root')) {
    try {
        const response = await fetch(getApiUrl('files_list') + `?action=files_list&path=${encodeURIComponent(path)}`);
        const data = await response.json();
        if (!data.success) throw new Error(data.message);
        
        container.innerHTML = '';
        data.files.forEach(file => {
            const li = document.createElement('li');
            li.className = 'tree-node';
            
            const row = document.createElement('div');
            row.className = 'tree-row';
            row.dataset.path = file.path;
            row.dataset.isDir = file.is_dir ? 'true' : 'false';
            
            // Indentation
            const depth = path ? path.split(/[\/\\]/).length : 0;
            for (let i = 0; i < depth; i++) {
                const indent = document.createElement('span');
                indent.className = 'tree-indent';
                row.appendChild(indent);
            }
            
            // Expand/Collapse Arrow
            const arrow = document.createElement('span');
            arrow.className = 'tree-arrow';
            if (file.is_dir) {
                arrow.textContent = '▶';
            }
            row.appendChild(arrow);
            
            // Icon
            const icon = document.createElement('span');
            icon.className = 'tree-icon';
            icon.textContent = file.is_dir ? '📁' : '📄';
            row.appendChild(icon);
            
            // Name
            const nameSpan = document.createElement('span');
            nameSpan.className = 'tree-name';
            nameSpan.textContent = file.name;
            row.appendChild(nameSpan);
            
            // Context Menu Button (3 dots)
            const contextMenuBtn = document.createElement('span');
            contextMenuBtn.className = 'tree-context-menu-btn';
            contextMenuBtn.textContent = '⋮';
            contextMenuBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                showTreeContextMenu(e, row.dataset.path, file.name, file.is_dir);
            });
            row.appendChild(contextMenuBtn);
            
            row.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                selectTreeNode(row);
                showTreeContextMenu(e, row.dataset.path, file.name, file.is_dir);
            });
            
            row.draggable = true;
            row.addEventListener('dragstart', (e) => {
                e.dataTransfer.setData('text/plain', row.dataset.path);
                e.dataTransfer.effectAllowed = 'copyMove';
            });
            
            li.appendChild(row);
            
            if (file.is_dir) {
                const subUl = document.createElement('ul');
                subUl.className = 'file-tree hidden';
                li.appendChild(subUl);
                
                row.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectTreeNode(row);
                    toggleFolder(row, subUl);
                });
                
                // Restore expanded state automatically
                if (state.expandedFolders.has(file.path)) {
                    subUl.classList.remove('hidden');
                    arrow.textContent = '▼';
                    loadFiles(file.path, subUl);
                }
            } else {
                row.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectTreeNode(row);
                });
                
                row.addEventListener('dblclick', (e) => {
                    e.stopPropagation();
                    openFile(file.path, file.name);
                });
            }
            
            container.appendChild(li);
        });
    } catch (err) {
        showToast("Erro ao carregar arquivos: " + err.message, "error");
    }
}

function selectTreeNode(rowElement) {
    if (state.selectedNode) {
        state.selectedNode.classList.remove('active-file');
    }
    rowElement.classList.add('active-file');
    state.selectedNode = rowElement;
    
    // Enable rename/delete actions
    document.getElementById('rename-node-btn').disabled = false;
    document.getElementById('delete-node-btn').disabled = false;
}

function toggleFolder(row, subUl) {
    const arrow = row.querySelector('.tree-arrow');
    const isCollapsed = subUl.classList.contains('hidden');
    
    if (isCollapsed) {
        subUl.classList.remove('hidden');
        arrow.textContent = '▼';
        state.expandedFolders.add(row.dataset.path);
        // Reload folder contents on expansion
        loadFiles(row.dataset.path, subUl);
    } else {
        subUl.classList.add('hidden');
        arrow.textContent = '▶';
        state.expandedFolders.delete(row.dataset.path);
    }
}

function copyPathToClipboard(path) {
    const normalized = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const done = () => {
        if (typeof showToast === 'function') showToast('Caminho copiado.', 'success');
    };
    const fail = () => {
        if (typeof showToast === 'function') showToast('Não foi possível copiar o caminho.', 'error');
    };

    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(normalized).then(done).catch(fail);
        return;
    }

    try {
        const ta = document.createElement('textarea');
        ta.value = normalized;
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) done(); else fail();
    } catch (_) {
        fail();
    }
}

function showTreeContextMenu(e, path, name, isDir) {
    let menu = document.getElementById('tree-context-menu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'tree-context-menu';
        menu.className = 'tree-context-menu';
        menu.innerHTML = `
            <div class="tree-context-menu-item" id="ctx-open" style="display: none;">👁️ Abrir</div>
            <div class="tree-context-menu-item" id="ctx-new-file" style="display: none;">📄+ Novo Arquivo</div>
            <div class="tree-context-menu-item" id="ctx-new-folder" style="display: none;">📁+ Nova Pasta</div>
            <div class="tree-context-menu-item" id="ctx-upload" style="display: none;">📤 Carregar arquivos</div>
            <div class="tree-context-menu-item" id="ctx-compare-select" style="display: none;">↔️ Selecionar para comparar</div>
            <div class="tree-context-menu-item" id="ctx-compare-with" style="display: none;">↔️ Comparar com selecionado</div>
            <div class="tree-context-menu-item" id="ctx-compare-active" style="display: none;">↔️ Comparar com aba ativa</div>
            <div id="ctx-plugin-items"></div>
            <div class="tree-context-menu-item" id="ctx-copy-path">📋 Copiar caminho</div>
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

    const openItem = document.getElementById('ctx-open');
    if (openItem) openItem.style.display = 'none';
    const downloadItem = document.getElementById('ctx-download');
    if (downloadItem) downloadItem.style.display = 'none';

    const uploadItem = document.getElementById('ctx-upload');
    const newFileItem = document.getElementById('ctx-new-file');
    const newFolderItem = document.getElementById('ctx-new-folder');
    const compareSelectItem = document.getElementById('ctx-compare-select');
    const compareWithItem = document.getElementById('ctx-compare-with');
    const compareActiveItem = document.getElementById('ctx-compare-active');
    const renameItem = document.getElementById('ctx-rename');
    const deleteItem = document.getElementById('ctx-delete');
    let copyPathItem = document.getElementById('ctx-copy-path');
    if (!copyPathItem) {
        copyPathItem = document.createElement('div');
        copyPathItem.className = 'tree-context-menu-item';
        copyPathItem.id = 'ctx-copy-path';
        copyPathItem.textContent = '📋 Copiar caminho';
        if (renameItem) menu.insertBefore(copyPathItem, renameItem);
        else menu.appendChild(copyPathItem);
    }
    copyPathItem.style.display = 'flex';
    copyPathItem.onclick = () => {
        menu.classList.remove('active');
        copyPathToClipboard(path);
    };
    if (renameItem) { renameItem.style.display = 'flex'; renameItem.textContent = '✏️ Renomear'; }
    if (deleteItem) { deleteItem.style.display = 'flex'; deleteItem.textContent = '❌ Excluir'; }
    
    if (isDir) {
        if (openItem) openItem.style.display = 'none';
        uploadItem.style.display = 'flex';
        uploadItem.onclick = () => {
            menu.classList.remove('active');
            openUploadModal(path);
        };
        newFileItem.style.display = 'flex';
        newFileItem.onclick = () => {
            menu.classList.remove('active');
            openNewNodeModal('file', path);
        };
        newFolderItem.style.display = 'flex';
        newFolderItem.onclick = () => {
            menu.classList.remove('active');
            openNewNodeModal('dir', path);
        };
        compareSelectItem.style.display = 'none';
        compareWithItem.style.display = 'none';
        compareActiveItem.style.display = 'none';
    } else {
        if (openItem) {
            openItem.style.display = 'flex';
            openItem.textContent = '👁️ Abrir';
            openItem.onclick = () => {
                menu.classList.remove('active');
                openFile(path, name);
            };
        }
        uploadItem.style.display = 'none';
        newFileItem.style.display = 'none';
        newFolderItem.style.display = 'none';

        const ext = (name.split('.').pop() || '').toLowerCase();
        const isBinaryPreview = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'pdf'].includes(ext);

        if (!isBinaryPreview && typeof selectForCompare === 'function') {
            compareSelectItem.style.display = 'flex';
            compareSelectItem.onclick = () => {
                menu.classList.remove('active');
                selectForCompare(path, name);
            };

            if (state.compareTarget && state.compareTarget.path !== path) {
                compareWithItem.style.display = 'flex';
                compareWithItem.textContent = `↔️ Comparar com ${state.compareTarget.name}`;
                compareWithItem.onclick = () => {
                    menu.classList.remove('active');
                    compareTargets(state.compareTarget, { path, name });
                };
            } else {
                compareWithItem.style.display = 'none';
            }

            const activeTab = state.activeTabPath ? state.openTabs[state.activeTabPath] : null;
            if (activeTab && typeof isTextTab === 'function' && isTextTab(activeTab) && activeTab.path !== path) {
                compareActiveItem.style.display = 'flex';
                compareActiveItem.textContent = `↔️ Comparar com aba ativa (${activeTab.name})`;
                compareActiveItem.onclick = () => {
                    menu.classList.remove('active');
                    compareTargets({ path: activeTab.path, name: activeTab.name }, { path, name });
                };
            } else {
                compareActiveItem.style.display = 'none';
            }
        } else {
            compareSelectItem.style.display = 'none';
            compareWithItem.style.display = 'none';
            compareActiveItem.style.display = 'none';
        }
    }

    // Items added by plugins (KodeWeb.addFileMenu).
    const pluginBox = document.getElementById('ctx-plugin-items');
    pluginBox.innerHTML = '';
    if (window.KodeWeb) {
        KodeWeb._fileMenuItems(path, isDir, name).forEach(item => {
            const el = document.createElement('div');
            el.className = 'tree-context-menu-item';
            el.textContent = (item.icon ? item.icon + ' ' : '') + item.label;
            el.onclick = () => {
                menu.classList.remove('active');
                item.run(path, isDir, name);
            };
            pluginBox.appendChild(el);
        });
    }

    document.getElementById('ctx-rename').onclick = () => {
        menu.classList.remove('active');
        showPrompt("Renomear Item", "Digite o novo nome:", name, (newName) => {
            if (newName && newName !== name) {
                renameNode(path, newName);
            }
        });
    };
    
    document.getElementById('ctx-delete').onclick = () => {
        menu.classList.remove('active');
        showConfirm(`Deseja realmente remover permanentemente: ${name}?`, () => {
            deleteNode(path);
        });
    };

    menu.classList.add('active');
    
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
    
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
        menu.style.left = `${e.clientX - rect.width}px`;
    }
    if (rect.bottom > window.innerHeight) {
        menu.style.top = `${e.clientY - rect.height}px`;
    }
}

window.openNewBlankFile = function() {
    const unnamedId = 'Untitled-' + Date.now();
    
    // Add to open tabs
    state.openTabs[unnamedId] = {
        path: unnamedId,
        name: 'Sem Título',
        isLocal: false,
        isNew: true, // Mark as new so we know it has no path yet
        session: ace.createEditSession("", "ace/mode/text")
    };
    
    // Create tab UI
    if (typeof createTabUI === 'function') {
        createTabUI(unnamedId, 'Sem Título');
    }
    activateTab(unnamedId);
};
