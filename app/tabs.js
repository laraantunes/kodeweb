// 6. Tabs & Ace Sessions Management
// Workspace paths always use "/". Up to v3.8.0 the server answered with "\\" on Windows for
// some actions (file tree, rename) and "/" for others (search), so a file could open twice.
function normalizeTabPath(path) {
    if (typeof path !== 'string' || path.indexOf('\\') === -1 || path.startsWith('ftp://') || path.startsWith('plugin_')) return path;
    return path.replace(/\\/g, '/');
}

async function openFile(path, name) {
    path = normalizeTabPath(path);
    // Check if tab already exists
    if (state.openTabs[path]) {
        activateTab(path);
        return;
    }
    
    if (state.openingFiles && state.openingFiles.has(path)) {
        return; // Already opening
    }
    if (!state.openingFiles) state.openingFiles = new Set();
    state.openingFiles.add(path);

    if (!name) name = path.split('/').pop().split('\\').pop();
    const ext = name.split('.').pop().toLowerCase();
    const isImage = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'bmp'].includes(ext);
    const isPdf = ext === 'pdf';
    
    if (isImage || isPdf || path.startsWith('plugin_')) {
        state.openTabs[path] = {
            path: path,
            name: name,
            isImage: isImage,
            isPdf: isPdf,
            isVirtual: path.startsWith('plugin_'),
            isDirty: false
        };
        createTabUI(path, name);
        activateTab(path);
        state.openingFiles.delete(path);
        return;
    }

    
    try {
        const formData = new FormData();
        let isFtp = false;
        let ftpConnId = '';
        let ftpPath = path;
        
        if (path.startsWith('ftp://')) {
            isFtp = true;
            const parts = path.replace('ftp://', '').split('/');
            ftpConnId = parts.shift();
            ftpPath = '/' + parts.join('/');
            
            formData.append('action', 'ftp_file_read');
            formData.append('connection_id', ftpConnId);
            formData.append('path', ftpPath);
        } else {
            formData.append('action', 'file_read');
            formData.append('path', path);
        }
        
        const response = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await response.json();
        if (!data.success) throw new Error(data.message);
        
        const mode = getAceMode(ext);
        
        // Create Edit Session
        const session = ace.createEditSession(data.content, mode);
        session.setUndoManager(new ace.UndoManager());
        
        let isDirty = false;
        const dirtyKey = 'kodeweb_dirty_' + path;
        let dirtyContent = localStorage.getItem(dirtyKey);
        if (dirtyContent === null && !isFtp && path.includes('/')) {
            // Unsaved changes kept under the old Windows key ("pasta\\arquivo"): move them over.
            const legacyKey = 'kodeweb_dirty_' + path.replace(/\//g, '\\');
            const legacy = localStorage.getItem(legacyKey);
            if (legacy !== null) {
                localStorage.setItem(dirtyKey, legacy);
                localStorage.removeItem(legacyKey);
                dirtyContent = legacy;
            }
        }
        
        if (dirtyContent !== null && dirtyContent !== data.content) {
            session.setValue(dirtyContent); // Makes it dirty in undo stack
            isDirty = true;
        } else if (dirtyContent !== null) {
            localStorage.removeItem(dirtyKey);
        }
        
        state.openTabs[path] = {
            path: path,
            name: name,
            session: session,
            isImage: false,
            isDirty: isDirty,
            mtime: data.mtime || null,
            editorconfig: data.editorconfig || null
        };
        
        createTabUI(path, name);
        activateTab(path);
        
        if (isDirty) {
            updateTabUI(path);
        }
        if (window.KodeWeb) KodeWeb.emit('open', state.openTabs[path]);
    } catch (err) {
        showToast("Erro ao abrir arquivo: " + err.message, "error");
    } finally {
        if (state.openingFiles) state.openingFiles.delete(path);
    }
}

function createTabUI(path, name) {
    const container = document.getElementById('tabs-container');
    
    const tab = document.createElement('div');
    tab.className = 'tab';
    tab.dataset.path = path;
    const opened = state.openTabs[path];
    tab.title = (opened && opened.fileHandle && opened.fileHandle.desktopPath) || path;
    tab.draggable = true;
    
    tab.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', path);
        tab.classList.add('dragging');
        setTimeout(() => tab.style.opacity = '0.5', 0);
    });
    
    tab.addEventListener('dragend', () => {
        tab.classList.remove('dragging');
        tab.style.opacity = '1';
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
    
    const tabImage = path.startsWith('plugin_') && window.KodeWeb ? KodeWeb._tabImage(path) : '';
    if (tabImage) {
        const img = document.createElement('img');
        img.className = 'tab-image';
        img.src = tabImage;
        img.alt = '';
        tab.appendChild(img);
    }

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = name;
    title.style.marginRight = '8px';
    tab.appendChild(title);
    
    const closeBtn = document.createElement('span');
    closeBtn.className = 'tab-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(tab.dataset.path);
    });
    tab.appendChild(closeBtn);
    
    tab.addEventListener('click', () => activateTab(tab.dataset.path));
    tab.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openTabContextMenu(e, tab.dataset.path);
    });
    
    tab.addEventListener('mousedown', (e) => {
        if (e.button === 1) { // Middle click
            e.preventDefault();
            e.stopPropagation();
            closeTab(tab.dataset.path);
        }
    });
    
    container.appendChild(tab);
}

function activateTab(path) {
    state.activeTabPath = path;
    
    // Update active tab UI class
    document.querySelectorAll('#tabs-container .tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.path === path);
    });
    
    const tabInfo = state.openTabs[path];
    
    // Update breadcrumb
    if (path === 'db_explorer') {
        updateBreadcrumb('Explorador de Banco de Dados');
    } else if (path === 'git_explorer') {
        updateBreadcrumb('Git Integrado');
    } else {
        updateBreadcrumb(path);
    }
    if (path === 'db_explorer') {
        // Hide editor, image preview and placeholder
        document.getElementById('no-file-placeholder').classList.add('hidden');
        document.getElementById('editor').classList.add('hidden');
        if(document.getElementById('image-preview-container')) document.getElementById('image-preview-container').classList.add('hidden');
        if(document.getElementById('ftp-explorer-container')) document.getElementById('ftp-explorer-container').classList.add('hidden');
        if(document.getElementById('git-explorer-container')) document.getElementById('git-explorer-container').classList.add('hidden');
        
        // Show db explorer
        document.getElementById('db-explorer-container').classList.remove('hidden');
        
        // Sync connections dropdown
        syncDbExplorerConnections();
    } else if (path && path.startsWith('ftp_explorer_')) {
        // Hide editor, DB explorer, image preview and placeholder
        document.getElementById('no-file-placeholder').classList.add('hidden');
        document.getElementById('editor').classList.add('hidden');
        if(document.getElementById('image-preview-container')) document.getElementById('image-preview-container').classList.add('hidden');
        if(document.getElementById('pdf-preview-container')) document.getElementById('pdf-preview-container').classList.add('hidden');
        document.getElementById('db-explorer-container').classList.add('hidden');
        if(document.getElementById('git-explorer-container')) document.getElementById('git-explorer-container').classList.add('hidden');
        
        // Show ftp explorer
        document.getElementById('ftp-explorer-container').classList.remove('hidden');

        // Sync active connection and load its file tree
        const connId = path.replace('ftp_explorer_', '');
        const tabInfo = state.openTabs[path];
        const connName = tabInfo ? tabInfo.name.replace('🛜 ', '') : 'Conexão FTP';
        
        window.activeFtpConnId = connId;
        document.getElementById("ftp-explorer-title").innerHTML = `<span style="font-size: 20px;">🌐</span> ${connName}`;
        if (typeof loadFtpTree === 'function') {
            loadFtpTree(connId, "/", document.getElementById("ftp-tree-root"));
        }
    } else if (path === 'git_explorer') {
        // Hide others, show git
        document.getElementById('no-file-placeholder').classList.add('hidden');
        document.getElementById('editor').classList.add('hidden');
        if(document.getElementById('image-preview-container')) document.getElementById('image-preview-container').classList.add('hidden');
        if(document.getElementById('pdf-preview-container')) document.getElementById('pdf-preview-container').classList.add('hidden');
        document.getElementById('db-explorer-container').classList.add('hidden');
        if(document.getElementById('ftp-explorer-container')) document.getElementById('ftp-explorer-container').classList.add('hidden');
        
        if(document.getElementById('git-explorer-container')) document.getElementById('git-explorer-container').classList.remove('hidden');
        
        // Load repos if not loaded
        if (document.getElementById('git-repo-select').options.length <= 1) {
            loadGitRepositories();
        }
    } else {
        // Hide db explorer and ftp explorer
        document.getElementById('db-explorer-container').classList.add('hidden');
        if(document.getElementById('ftp-explorer-container')) document.getElementById('ftp-explorer-container').classList.add('hidden');
        if(document.getElementById('git-explorer-container')) document.getElementById('git-explorer-container').classList.add('hidden');
        
        const editorEl = document.getElementById('editor');
        const placeholderEl = document.getElementById('no-file-placeholder');
        const imgContainer = document.getElementById('image-preview-container');
        const pdfContainer = document.getElementById('pdf-preview-container');
        
        if (tabInfo && tabInfo.isImage) {
            editorEl.classList.add('hidden');
            placeholderEl.classList.add('hidden');
            pdfContainer.classList.add('hidden');
            
            const imgEl = document.getElementById('image-preview-element');
            const infoEl = document.getElementById('image-preview-info');
            
            imgEl.onload = function() {
                infoEl.textContent = `${this.naturalWidth} x ${this.naturalHeight} pixels`;
            };
            
            const buildServeUrl = (filePath) => {
                if (filePath.startsWith('ftp://')) {
                    const parts = filePath.replace('ftp://', '').split('/');
                    const ftpConnId = parts.shift();
                    const ftpPath = '/' + parts.join('/');
                    return getApiUrl('ftp_file_serve') + `?action=ftp_file_serve&connection_id=${encodeURIComponent(ftpConnId)}&path=${encodeURIComponent(ftpPath)}&_t=${new Date().getTime()}`;
                }
                return getApiUrl('file_serve') + `?action=file_serve&path=${encodeURIComponent(filePath)}&_t=${new Date().getTime()}`;
            };

            if (tabInfo.isLocal) {
                imgEl.src = tabInfo.localDataUrl;
            } else {
                imgEl.src = buildServeUrl(path);
            }
            imgContainer.classList.remove('hidden');
        } else if (tabInfo && tabInfo.isPdf) {
            editorEl.classList.add('hidden');
            placeholderEl.classList.add('hidden');
            imgContainer.classList.add('hidden');
            
            const pdfEl = document.getElementById('pdf-preview-element');
            if (tabInfo.isLocal) {
                pdfEl.src = tabInfo.localDataUrl;
            } else if (path.startsWith('ftp://')) {
                const parts = path.replace('ftp://', '').split('/');
                const ftpConnId = parts.shift();
                const ftpPath = '/' + parts.join('/');
                pdfEl.src = getApiUrl('ftp_file_serve') + `?action=ftp_file_serve&connection_id=${encodeURIComponent(ftpConnId)}&path=${encodeURIComponent(ftpPath)}&_t=${new Date().getTime()}`;
            } else {
                pdfEl.src = getApiUrl('file_serve') + `?action=file_serve&path=${encodeURIComponent(path)}&_t=${new Date().getTime()}`;
            }
            pdfContainer.classList.remove('hidden');
        } else if (tabInfo) {
            if(imgContainer) imgContainer.classList.add('hidden');
            if(pdfContainer) pdfContainer.classList.add('hidden');
            document.querySelectorAll('.plugin-container').forEach(el => el.classList.add('hidden'));
            
            // Hide placeholder, show editor before setting session so Ace measures dimensions properly
            document.getElementById('no-file-placeholder').classList.add('hidden');
            document.getElementById('editor').classList.remove('hidden');

            // Swap Ace session
            applySessionPrefs(tabInfo);
            state.editor.setSession(tabInfo.session);
            state.editor.setReadOnly(!!tabInfo.readOnly);
            state.editor.resize();
            state.editor.focus();
        }
    }
    
    if (path && path.startsWith('plugin_')) {
        if (window.KodeWeb) KodeWeb._ensureTab(path);
        document.getElementById('no-file-placeholder').classList.add('hidden');
        document.getElementById('editor').classList.add('hidden');
        if(document.getElementById('image-preview-container')) document.getElementById('image-preview-container').classList.add('hidden');
        if(document.getElementById('pdf-preview-container')) document.getElementById('pdf-preview-container').classList.add('hidden');
        document.getElementById('db-explorer-container').classList.add('hidden');
        if(document.getElementById('ftp-explorer-container')) document.getElementById('ftp-explorer-container').classList.add('hidden');
        if(document.getElementById('git-explorer-container')) document.getElementById('git-explorer-container').classList.add('hidden');
        
        document.querySelectorAll('.plugin-container').forEach(el => el.classList.add('hidden'));
        const pluginContainer = document.getElementById(path + '-container');
        if (pluginContainer) pluginContainer.classList.remove('hidden');
    }
    
    // Markdown Preview Toggle Logic
    const mdBtn = document.getElementById('md-toggle-btn');
    const isMarkdown = tabInfo && tabInfo.name && (tabInfo.name.endsWith('.md') || tabInfo.name.endsWith('.markdown'));
    
    if (isMarkdown && !tabInfo.isImage) {
        if(mdBtn) mdBtn.classList.remove('hidden');
        if (typeof mdPreviewActive !== 'undefined' && mdPreviewActive) {
            if (typeof updateMdPreview === 'function') updateMdPreview();
        }
    } else {
        if(mdBtn) mdBtn.classList.add('hidden');
        if (typeof mdPreviewActive !== 'undefined' && mdPreviewActive) {
            if (typeof toggleMdPreview === 'function') toggleMdPreview(); // Force close preview when switching to non-markdown
        }
    }
    // Shows only this plugin's container (if any) and tells the plugins which tab is in front.
    if (window.KodeWeb) KodeWeb._afterActivate(path);
    saveTabsState();
}

function cycleTabs(direction) {
    const container = document.getElementById('tabs-container');
    const tabs = Array.from(container.querySelectorAll('.tab'));
    if (tabs.length <= 1) return;
    
    let currentIndex = -1;
    for (let i = 0; i < tabs.length; i++) {
        if (tabs[i].classList.contains('active')) {
            currentIndex = i;
            break;
        }
    }
    
    if (currentIndex !== -1) {
        let nextIndex = (currentIndex + direction) % tabs.length;
        if (nextIndex < 0) nextIndex = tabs.length - 1;
        
        const nextPath = tabs[nextIndex].dataset.path;
        activateTab(nextPath);
    }
}

function closeTab(path) {
    const tabInfo = state.openTabs[path];
    if (tabInfo && tabInfo.isDirty) {
        showConfirm(`O arquivo "${tabInfo.name}" possui alterações não salvas. Deseja realmente fechar?`, () => {
            proceedCloseTab(path);
        });
    } else {
        proceedCloseTab(path);
    }
}

function proceedCloseTab(path) {
    // Remember workspace files so Ctrl+Shift+T / Alt+Shift+T can reopen them.
    const closing = state.openTabs[path];
    if (closing && !closing.isSpecial && !closing.isLocal && !closing.isNew) {
        if (!state.closedTabs) state.closedTabs = [];
        state.closedTabs = state.closedTabs.filter(t => t.path !== path);
        state.closedTabs.push({ path: closing.path, name: closing.name });
        if (state.closedTabs.length > 20) state.closedTabs.shift();
    }
    // Remove from UI
    const tabElement = document.querySelector(`.tab[data-path="${CSS.escape(path)}"]`);
    if (tabElement) tabElement.remove();
    
    delete state.openTabs[path];
    localStorage.removeItem('kodeweb_dirty_' + path);
    if (window.KodeWeb && path.startsWith('plugin_')) KodeWeb._closed(path);
    
    // Switch to another tab if closing active
    if (state.activeTabPath === path) {
        const remainingPaths = Object.keys(state.openTabs);
        if (remainingPaths.length > 0) {
            activateTab(remainingPaths[remainingPaths.length - 1]);
        } else {
            state.activeTabPath = null;
            document.getElementById('no-file-placeholder').classList.remove('hidden');
            document.getElementById('editor').classList.add('hidden');
            if(document.getElementById('image-preview-container')) document.getElementById('image-preview-container').classList.add('hidden');
            if(document.getElementById('pdf-preview-container')) document.getElementById('pdf-preview-container').classList.add('hidden');
            document.getElementById('db-explorer-container').classList.add('hidden');
            if(document.getElementById('ftp-explorer-container')) document.getElementById('ftp-explorer-container').classList.add('hidden');
            if(document.getElementById('git-explorer-container')) document.getElementById('git-explorer-container').classList.add('hidden');
            document.querySelectorAll('.plugin-container').forEach(el => el.classList.add('hidden'));
            if (window.KodeWeb) KodeWeb._afterActivate(null);
            updateBreadcrumb('');
        }
    }
    saveTabsState();
}

function updateTabUI(path) {
    const tabElement = document.querySelector(`.tab[data-path="${CSS.escape(path)}"]`);
    if (tabElement) {
        tabElement.classList.toggle('dirty', state.openTabs[path].isDirty);
    }
}

async function saveActiveFile(force = false) {
    if (!state.activeTabPath) return;
    
    const tab = state.openTabs[state.activeTabPath];
    if (!tab || !tab.session) return;
    if (!tab.isNew && !tab.isLocal) applyEditorconfigOnSave(tab);
    // Plugins may change the text (format) or stop the save (syntax error) before it is written.
    if (!tab.isNew && window.KodeWeb && !(await KodeWeb._beforeSave(tab))) return;
    const content = tab.session.getValue();
    
    if (tab.isNew) {
        if (typeof openSaveAsModal === 'function') {
            openSaveAsModal();
        }
        return;
    }
    
    if (tab.isLocal && tab.readOnly && !tab.isSpecial) {
        showToast('Este arquivo não está em UTF-8 e foi aberto só para leitura.', 'error');
        return;
    }

    if (tab.isLocal) {
        if (tab.fileHandle && typeof tab.fileHandle.createWritable === 'function') {
            try {
                const writable = await tab.fileHandle.createWritable();
                await writable.write(content);
                await writable.close();

                tab.isDirty = false;
                tab.session.getUndoManager().markClean();
                updateTabUI(tab.path);
                localStorage.setItem('kodeweb_dirty_' + tab.path, content);
                if (typeof saveTabsState === 'function') saveTabsState();
                showToast("Arquivo local salvo com sucesso!", "success");
                return;
            } catch (err) {
                if (err && err.name === 'AbortError') return;
                if (tab.fileHandle.desktopPath) {
                    showToast('Não foi possível salvar: ' + err.message, 'error');
                    return;
                }
                console.warn("Falha ao gravar diretamente no arquivo local, usando alternativa:", err);
            }
        }

        if (typeof window.showSaveFilePicker === 'function') {
            try {
                const handle = await window.showSaveFilePicker({
                    suggestedName: tab.name
                });
                const writable = await handle.createWritable();
                await writable.write(content);
                await writable.close();

                tab.fileHandle = handle;
                tab.name = handle.name || tab.name;
                tab.isDirty = false;
                tab.session.getUndoManager().markClean();
                const tabEl = document.querySelector(`.tab[data-path="${CSS.escape(tab.path)}"] .tab-title`);
                if (tabEl) tabEl.textContent = tab.name;
                updateTabUI(tab.path);
                updateBreadcrumb(tab.path);
                localStorage.setItem('kodeweb_dirty_' + tab.path, content);
                if (typeof saveTabsState === 'function') saveTabsState();
                showToast("Arquivo local salvo com sucesso!", "success");
                return;
            } catch (err) {
                if (err && err.name === 'AbortError') return;
            }
        }

        // Fallback: Trigger browser download
        const blob = new Blob([content], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = tab.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        tab.isDirty = false;
        tab.session.getUndoManager().markClean();
        updateTabUI(tab.path);
        localStorage.setItem('kodeweb_dirty_' + tab.path, content);
        if (typeof saveTabsState === 'function') saveTabsState();
        showToast("Arquivo baixado com sucesso.", "success");
        return;
    }
    
    const formData = new FormData();
    
    if (tab.path.startsWith('ftp://')) {
        const parts = tab.path.replace('ftp://', '').split('/');
        const ftpConnId = parts.shift();
        const ftpPath = '/' + parts.join('/');
        
        formData.append('action', 'ftp_file_save');
        formData.append('connection_id', ftpConnId);
        formData.append('path', ftpPath);
    } else {
        formData.append('action', 'file_save');
        formData.append('path', tab.path);
        if (tab.mtime) formData.append('expected_mtime', tab.mtime);
        if (force) formData.append('force', '1');
    }
    formData.append('content', content);
    
    try {
        const response = await fetch(getApiUrl(formData.get('action')), { method: 'POST', body: formData });
        const data = await response.json();
        
        if (data.success) {
            if (data.mtime) tab.mtime = data.mtime;
            tab.isDirty = false;
            tab.session.getUndoManager().markClean();
            updateTabUI(tab.path);
            localStorage.removeItem('kodeweb_dirty_' + tab.path);
            showToast("Arquivo salvo com sucesso.", "success");
            if (window.KodeWeb) KodeWeb.emit('saved', tab);
        } else if (data.conflict) {
            openSaveConflict(tab);
        } else {
            throw new Error(data.message);
        }
    } catch (err) {
        showToast("Erro ao salvar arquivo: " + err.message, "error");
    }
}

function getAceMode(ext) {
    const modes = {
        'php': 'ace/mode/php',
        'js': 'ace/mode/javascript',
        'mjs': 'ace/mode/javascript',
        'cjs': 'ace/mode/javascript',
        'jsx': 'ace/mode/jsx',
        'ts': 'ace/mode/typescript',
        'tsx': 'ace/mode/tsx',
        'css': 'ace/mode/css',
        'scss': 'ace/mode/scss',
        'less': 'ace/mode/less',
        'html': 'ace/mode/html',
        'htm': 'ace/mode/html',
        'svg': 'ace/mode/svg',
        'json': 'ace/mode/json',
        'sql': 'ace/mode/sql',
        'md': 'ace/mode/markdown',
        'markdown': 'ace/mode/markdown',
        'txt': 'ace/mode/text',
        'log': 'ace/mode/text',
        'csv': 'ace/mode/text',
        'xml': 'ace/mode/xml',
        'yml': 'ace/mode/yaml',
        'yaml': 'ace/mode/yaml',
        'ini': 'ace/mode/ini',
        'conf': 'ace/mode/ini',
        'env': 'ace/mode/sh',
        'sh': 'ace/mode/sh',
        'bat': 'ace/mode/batchfile',
        'ps1': 'ace/mode/powershell',
        'py': 'ace/mode/python',
        'rb': 'ace/mode/ruby',
        'go': 'ace/mode/golang',
        'rs': 'ace/mode/rust',
        'c': 'ace/mode/c_cpp',
        'cpp': 'ace/mode/c_cpp',
        'h': 'ace/mode/c_cpp',
        'java': 'ace/mode/java',
        'cs': 'ace/mode/csharp',
        'htaccess': 'ace/mode/apache_conf',
        'diff': 'ace/mode/diff',
        'patch': 'ace/mode/diff'
    };
    return modes[ext.toLowerCase()] || 'ace/mode/text';
}

function updateBreadcrumb(path) {
    const breadcrumb = document.getElementById('breadcrumb');
    breadcrumb.innerHTML = '';
    
    if (!path) {
        breadcrumb.textContent = 'Nenhum arquivo aberto';
        return;
    }

    const tabInfo = state.openTabs[path];
    if (path.startsWith('plugin_')) {
        if (tabInfo && tabInfo.name) {
            const item = document.createElement('span');
            item.className = 'breadcrumb-item';
            item.textContent = tabInfo.name;
            breadcrumb.appendChild(item);
            return;
        }
    }
    
    if (tabInfo && tabInfo.isNew) {
        const item = document.createElement('span');
        item.className = 'breadcrumb-item';
        item.textContent = tabInfo.name;
        breadcrumb.appendChild(item);
    } else if (tabInfo && tabInfo.isLocal) {
        const localBadge = document.createElement('span');
        localBadge.className = 'breadcrumb-item';
        localBadge.textContent = '💻 Arquivo Local';
        breadcrumb.appendChild(localBadge);

        const separator = document.createElement('span');
        separator.className = 'breadcrumb-separator';
        separator.textContent = ' / ';
        breadcrumb.appendChild(separator);

        const item = document.createElement('span');
        item.className = 'breadcrumb-item';
        item.textContent = tabInfo.name;
        if (tabInfo.fileHandle && tabInfo.fileHandle.desktopPath) item.title = tabInfo.fileHandle.desktopPath;
        breadcrumb.appendChild(item);
    } else {

    const parts = path.split(/[\/\\]/);
    let currentAccumulated = '';
    
    parts.forEach((part, index) => {
        if (index > 0) {
            const separator = document.createElement('span');
            separator.className = 'breadcrumb-separator';
            separator.textContent = ' / ';
            breadcrumb.appendChild(separator);
        }
        
        currentAccumulated += (index > 0 ? '/' : '') + part;
        
        const item = document.createElement('span');
        item.className = 'breadcrumb-item';
        item.textContent = part;
        
        breadcrumb.appendChild(item);
    });
    }

    if (!path.startsWith('plugin_') && path !== 'Explorador de Banco de Dados' && path !== 'Git Integrado') {
        const actionsContainer = document.createElement('span');
        actionsContainer.style.marginLeft = '10px';
        actionsContainer.innerHTML = `
            <span title="Salvar (Ctrl+S)" style="cursor:pointer; margin-right:8px; color:var(--text-muted); font-size:14px;" onclick="saveActiveFile()" onmouseover="this.style.color='var(--accent)'" onmouseout="this.style.color='var(--text-muted)'">💾</span>
            <span title="Salvar Como... (Ctrl+Shift+S)" style="cursor:pointer; color:var(--text-muted); font-size:14px;" onclick="openSaveAsModal()" onmouseover="this.style.color='var(--accent)'" onmouseout="this.style.color='var(--text-muted)'">📤</span>
        `;
        breadcrumb.appendChild(actionsContainer);
    }
}


// The file changed on disk since it was opened: reload it or overwrite it.
function openSaveConflict(tab) {
    document.getElementById('save-conflict-name').textContent = tab.name;
    document.getElementById('save-conflict-force-btn').onclick = () => {
        closeModal('modal-save-conflict');
        activateTab(tab.path);
        saveActiveFile(true);
    };
    document.getElementById('save-conflict-compare-btn').onclick = async () => {
        closeModal('modal-save-conflict');
        await compareTabWithDisk(tab.path);
    };
    document.getElementById('save-conflict-reload-btn').onclick = async () => {
        closeModal('modal-save-conflict');
        await reloadTabFromDisk(tab.path);
    };
    document.getElementById('modal-save-conflict').classList.add('active');
}

// Opens a diff tab: file on disk (-) against what is in the editor (+).
async function compareTabWithDisk(path) {
    const tab = state.openTabs[path];
    if (!tab) return;
    const formData = new FormData();
    formData.append('action', 'file_read');
    formData.append('path', path);
    try {
        const response = await fetch(getApiUrl('file_read'), { method: 'POST', body: formData });
        const data = await response.json();
        if (!data.success) throw new Error(data.message);
        const diff = unifiedLineDiff(data.content, tab.session.getValue(), `${tab.name} (no disco)`, `${tab.name} (no editor)`);
        openDiffTab(`[Comparar] ${tab.name}`, diff || '(O conteúdo do disco e do editor é igual.)');
        showToast('Linhas com - estão no disco; com + estão no editor. Volte à aba do arquivo para salvar ou recarregar.', 'info');
    } catch (err) {
        showToast('Erro ao comparar: ' + err.message, 'error');
    }
}

async function reloadTabFromDisk(path) {
    const tab = state.openTabs[path];
    if (!tab) return;
    const formData = new FormData();
    formData.append('action', 'file_read');
    formData.append('path', path);
    try {
        const response = await fetch(getApiUrl('file_read'), { method: 'POST', body: formData });
        const data = await response.json();
        if (!data.success) throw new Error(data.message);
        tab.session.setValue(data.content);
        tab.session.getUndoManager().markClean();
        tab.mtime = data.mtime || null;
        if (data.editorconfig) tab.editorconfig = data.editorconfig;
        tab.isDirty = false;
        localStorage.removeItem('kodeweb_dirty_' + path);
        updateTabUI(path);
        showToast("Arquivo recarregado do disco.", "success");
    } catch (err) {
        showToast("Erro ao recarregar: " + err.message, "error");
    }
}

// Warn before leaving the page with unsaved tabs (drafts are kept, but the warning avoids surprises).
window.addEventListener('beforeunload', (e) => {
    if (window.__kwSwitchingWorkspace) return; // local and new tabs are kept for when this workspace comes back
    const hasDirty = Object.values(state.openTabs || {}).some(t => t && t.isDirty && !t.isSpecial);
    if (hasDirty) {
        e.preventDefault();
        e.returnValue = '';
    }
});

// --- Tab context menu: close others / to the right / all, reopen closed ---

function orderedTabPaths() {
    return Array.from(document.querySelectorAll('#tabs-container .tab')).map(t => t.dataset.path);
}

// Closes several tabs; asks once when some of them have unsaved changes.
function closeTabsBatch(paths) {
    paths = paths.filter(p => state.openTabs[p]);
    if (!paths.length) return;
    const dirty = paths.filter(p => state.openTabs[p].isDirty);
    const run = () => paths.forEach(p => proceedCloseTab(p));
    if (dirty.length) {
        const names = dirty.map(p => state.openTabs[p].name).join(', ');
        showConfirm(`${dirty.length === 1 ? 'Este arquivo tem' : 'Estes arquivos têm'} alterações não salvas: ${names}. Deseja realmente fechar?`, run);
    } else {
        run();
    }
}

function reopenClosedTab() {
    if (!state.closedTabs || !state.closedTabs.length) {
        showToast('Nenhuma aba fechada para reabrir.', 'info');
        return;
    }
    const last = state.closedTabs.pop();
    openFile(last.path, last.name);
}

function openTabContextMenu(e, path) {
    let menu = document.getElementById('tab-context-menu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'tab-context-menu';
        menu.className = 'tree-context-menu';
        document.body.appendChild(menu);
        document.addEventListener('click', () => menu.classList.remove('active'));
        window.addEventListener('blur', () => menu.classList.remove('active'));
    }
    const order = orderedTabPaths();
    const idx = order.indexOf(path);
    const tab = state.openTabs[path];
    const items = [
        { label: 'Fechar', run: () => closeTab(path) },
        { label: 'Fechar outras', run: () => closeTabsBatch(order.filter(p => p !== path)), disabled: order.length < 2 },
        { label: 'Fechar à direita', run: () => closeTabsBatch(order.slice(idx + 1)), disabled: idx === order.length - 1 },
        { label: 'Fechar salvas', run: () => closeTabsBatch(order.filter(p => !state.openTabs[p].isDirty)) },
        { label: 'Fechar todas', run: () => closeTabsBatch(order) },
        { sep: true },
        { label: 'Reabrir aba fechada', hint: 'Alt+Shift+T', run: reopenClosedTab, disabled: !(state.closedTabs && state.closedTabs.length) },
    ];
    if (tab && typeof isTextTab === 'function' && isTextTab(tab)) {
        const comparableTabs = typeof getComparableOpenTabs === 'function' ? getComparableOpenTabs().filter(t => t.path !== path) : [];
        items.push({ sep: true });
        items.push({ label: 'Selecionar para comparar', run: () => selectForCompare(path, tab.name) });
        if (state.compareTarget && state.compareTarget.path !== path) {
            items.push({
                label: `Comparar com ${state.compareTarget.name}`,
                run: () => compareTargets(state.compareTarget, { path, name: tab.name }),
            });
        }
        if (comparableTabs.length === 1 && !(state.compareTarget && state.compareTarget.path === comparableTabs[0].path)) {
            items.push({
                label: `Comparar com ${comparableTabs[0].name}`,
                run: () => compareTargets({ path, name: tab.name }, { path: comparableTabs[0].path, name: comparableTabs[0].name }),
            });
        } else if (comparableTabs.length > 1) {
            items.push({
                label: 'Comparar com outra aba…',
                run: () => openCompareWithTabPicker(path),
            });
        }
    }
    if (tab && !tab.isSpecial && !tab.isLocal && !tab.isNew) {
        items.push({ sep: true });
        items.push({ label: 'Copiar caminho', run: () => navigator.clipboard.writeText(path).then(() => showToast('Caminho copiado.', 'success')) });
        if (!path.startsWith('ftp://')) items.push({ label: 'Blame (Git): quem alterou cada linha', run: () => openGitBlame(path) });
    }
    menu.innerHTML = '';
    items.forEach(it => {
        if (it.sep) {
            const hr = document.createElement('div');
            hr.style.cssText = 'height:1px;background:var(--border-color);margin:4px 0;';
            menu.appendChild(hr);
            return;
        }
        const el = document.createElement('div');
        el.className = 'tree-context-menu-item';
        el.style.justifyContent = 'space-between';
        el.innerHTML = `<span>${escapeHTML(it.label)}</span>` + (it.hint ? `<span style="color:var(--text-muted);font-size:11px;">${escapeHTML(it.hint)}</span>` : '');
        if (it.disabled) {
            el.style.opacity = '0.45';
            el.style.pointerEvents = 'none';
        }
        el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            menu.classList.remove('active');
            it.run();
        });
        menu.appendChild(el);
    });
    menu.classList.add('active');
    const w = menu.offsetWidth || 200, h = menu.offsetHeight || 220;
    menu.style.left = Math.min(e.clientX, window.innerWidth - w - 8) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - h - 8) + 'px';
}
