// 14. Local Storage State Management
function savePanelsState() {
    if (window.__kwSwitchingWorkspace) return; // the next workspace's state is already in place
    const panels = {
        left: document.getElementById('panel-left').classList.contains('hidden'),
        right: document.getElementById('panel-right').classList.contains('hidden'),
        bottom: document.getElementById('panel-bottom').classList.contains('hidden')
    };
    try {
        localStorage.setItem('kodeweb_panels', JSON.stringify(panels));
        try {
            localStorage.setItem('kodeweb_expanded_folders', JSON.stringify(Array.from(state.expandedFolders)));
        } catch(e) {}
    } catch(e) {}
}

function restorePanelsState() {
    try {
        const saved = JSON.parse(localStorage.getItem('kodeweb_panels'));
        if (saved) {
            if (saved.left) document.getElementById('toggle-left-btn').click();
            if (saved.right) document.getElementById('toggle-right-btn').click();
            if (saved.bottom) document.getElementById('toggle-bottom-btn').click();
        }
    } catch(e) {}
}

function saveTabsState() {
    if (typeof saveTabsState.timeout !== 'undefined') clearTimeout(saveTabsState.timeout);
    saveTabsState.timeout = setTimeout(() => {
        if (window.__kwSwitchingWorkspace) return;
        const tabsData = [];
        // Use DOM order to preserve drag and drop reordering
        const domTabs = document.querySelectorAll('#tabs-container .tab');
        let orderedPaths = [];
        if (domTabs.length > 0) {
            domTabs.forEach(t => orderedPaths.push(t.dataset.path));
        } else {
            orderedPaths = Object.keys(state.openTabs);
        }
        
        orderedPaths.forEach(path => {
            const t = state.openTabs[path];
            if (!t) return;
            if (t.isLocal && (t.isImage || t.isPdf)) return; // Do not persist local images or pdfs
            tabsData.push({
                path: t.path,
                name: t.name,
                isSpecial: t.isSpecial || false,
                isImage: t.isImage || false,
                isPdf: t.isPdf || false,
                isLocal: t.isLocal || false,
                isNew: t.isNew || false,
                isDirty: t.isDirty || false,
                readOnly: t.readOnly || undefined,
                desktopPath: (t.fileHandle && t.fileHandle.desktopPath) || undefined
            });
        });
        try {
            localStorage.setItem('kodeweb_tabs', JSON.stringify({
                tabs: tabsData,
                active: state.activeTabPath && state.openTabs[state.activeTabPath] && !(state.openTabs[state.activeTabPath].isLocal && (state.openTabs[state.activeTabPath].isImage || state.openTabs[state.activeTabPath].isPdf)) ? state.activeTabPath : null
            }));
        } catch(e) {}
    }, 200);
}

async function restoreTabsState() {
    try {
        const saved = JSON.parse(localStorage.getItem('kodeweb_tabs'));
        if (saved && saved.tabs && saved.tabs.length > 0) {
            for (const t of saved.tabs) {
                // Tab of a plugin that was turned off (or failed to load): skip it.
                if (t.path.startsWith('plugin_') && !(window.KodeWeb && KodeWeb._hasTab(t.path))) continue;
                if (t.isSpecial && t.path === 'db_explorer') {
                    openDbExplorer();
                } else if (t.isSpecial && t.path === 'git_explorer') {
                    openGitExplorer();
                } else if (t.isSpecial && t.path.startsWith('ftp_explorer_')) {
                    const connId = t.path.replace('ftp_explorer_', '');
                    const connName = t.name.replace('🛜 ', '');
                    openFtpExplorer(connId, connName);
                } else if (t.isLocal) {
                    const content = localStorage.getItem('kodeweb_dirty_' + t.path);
                    if (content !== null) {
                        const handle = t.desktopPath && typeof desktopFileHandle === 'function' ? desktopFileHandle(t.desktopPath, t.name) : null;
                        openLocalFile({ name: t.name, type: 'text/plain' }, content, t.path, handle, t.isDirty !== false, !!t.readOnly);
                    }
                } else if (t.isNew) {
                    state.openTabs[t.path] = {
                        path: t.path,
                        name: t.name,
                        isLocal: false,
                        isNew: true,
                        session: ace.createEditSession("", "ace/mode/text")
                    };
                    const content = localStorage.getItem('kodeweb_dirty_' + t.path);
                    if (content !== null) {
                        state.openTabs[t.path].session.setValue(content);
                        state.openTabs[t.path].isDirty = true;
                    }
                    if (typeof createTabUI === 'function') createTabUI(t.path, t.name);
                } else {
                    await openFile(t.path, t.name);
                }
            }
            const active = typeof normalizeTabPath === 'function' ? normalizeTabPath(saved.active) : saved.active;
            if (!state.launchedViaFileHandler && active && state.openTabs[active]) {
                activateTab(active);
            }
        }
    } catch(e) {}
}

function initLocalFileDrop() {
    const editorWrapper = document.querySelector('.editor-wrapper');
    if (!editorWrapper) return;
    
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
        editorWrapper.addEventListener(eventName, e => {
            e.preventDefault();
            e.stopPropagation();
        });
    });
    
    editorWrapper.addEventListener('dragover', () => {
        editorWrapper.classList.add('drag-over');
    });
    
    editorWrapper.addEventListener('dragleave', (e) => {
        if (!editorWrapper.contains(e.relatedTarget)) {
            editorWrapper.classList.remove('drag-over');
        }
    });
    
    editorWrapper.addEventListener('drop', (e) => {
        editorWrapper.classList.remove('drag-over');
        
        const dt = e.dataTransfer;
        if (!dt) return;

        // Prefer File System Access API handles when available so Ctrl+S can save directly to disk
        if (dt.items && dt.items.length > 0 && typeof dt.items[0].getAsFileSystemHandle === 'function') {
            const handlePromises = Array.from(dt.items)
                .filter(item => item.kind === 'file')
                .map(item => item.getAsFileSystemHandle());

            Promise.all(handlePromises).then(async (handles) => {
                for (const handle of handles) {
                    if (handle && handle.kind === 'file') {
                        await processLocalFileHandle(handle);
                    }
                }
            }).catch(err => {
                console.error('Erro ao processar arquivo arrastado via FileSystemHandle:', err);
            });
            return;
        }

        if (!dt.files || dt.files.length === 0) return;
        
        Array.from(dt.files).forEach(file => {
            readAndOpenLocalFile(file, null);
        });
    });
}

function initFileHandler() {
    if ('launchQueue' in window) {
        window.launchQueue.setConsumer(async (launchParams) => {
            if (!launchParams || !launchParams.files || launchParams.files.length === 0) {
                return;
            }
            state.launchedViaFileHandler = true;
            await window.__kwTabsReady; // the saved tabs come back first
            for (const fileHandle of launchParams.files) {
                try {
                    if (fileHandle.kind && fileHandle.kind !== 'file') continue;
                    await processLocalFileHandle(fileHandle);
                } catch (err) {
                    console.error('Erro ao abrir arquivo via PWA File Handler:', err);
                    if (typeof showToast === 'function') {
                        showToast('Erro ao abrir arquivo local: ' + err.message, 'error');
                    }
                }
            }
        });
    }

    // Consume any pending files queued during login screen redirect
    if ('indexedDB' in window) {
        try {
            const req = indexedDB.open('kodeweb_pwa_db', 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('pending_files')) {
                    db.createObjectStore('pending_files', { autoIncrement: true });
                }
            };
            req.onsuccess = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('pending_files')) return;
                const tx = db.transaction('pending_files', 'readwrite');
                const store = tx.objectStore('pending_files');
                const getAllReq = store.getAll();
                getAllReq.onsuccess = async () => {
                    const handles = getAllReq.result || [];
                    if (handles.length > 0) {
                        state.launchedViaFileHandler = true;
                        const clearTx = db.transaction('pending_files', 'readwrite');
                        clearTx.objectStore('pending_files').clear();
                        await window.__kwTabsReady;
                        for (const fileHandle of handles) {
                            try {
                                await processLocalFileHandle(fileHandle);
                            } catch (err) {
                                console.error('Erro ao abrir arquivo pendente pós-login:', err);
                            }
                        }
                    }
                };
            };
        } catch (e) {}
    }
}

/** Opens one local file at a time, so two launches never race for the same tab. */
function processLocalFileHandle(fileHandle) {
    const run = () => openLocalFileHandle(fileHandle);
    const result = (processLocalFileHandle.queue || Promise.resolve()).then(run, run);
    processLocalFileHandle.queue = result.catch(() => {});
    return result;
}

async function openLocalFileHandle(fileHandle) {
    // Request read permission if needed (e.g. when restored from IndexedDB after login)
    if (typeof fileHandle.queryPermission === 'function') {
        try {
            const perm = await fileHandle.queryPermission({ mode: 'read' });
            if (perm !== 'granted' && typeof fileHandle.requestPermission === 'function') {
                await fileHandle.requestPermission({ mode: 'read' });
            }
        } catch (e) {}
    }

    // Only the same file on disk reuses a tab: the name alone is not enough (index.php is everywhere).
    for (const existingPath of Object.keys(state.openTabs)) {
        const existingTab = state.openTabs[existingPath];
        if (!existingTab || !existingTab.fileHandle || typeof existingTab.fileHandle.isSameEntry !== 'function') continue;
        let same = false;
        try { same = await existingTab.fileHandle.isSameEntry(fileHandle); } catch (e) {}
        if (!same) continue;
        // Pick up what changed on disk, but never over unsaved changes
        if (existingTab.session && !existingTab.isDirty) {
            const { text } = await readLocalText(await fileHandle.getFile());
            if (!existingTab.isDirty && existingTab.session.getValue() !== text) {
                existingTab.session.setValue(text);
                existingTab.session.getUndoManager().markClean();
                try { localStorage.setItem('kodeweb_dirty_' + existingPath, text); } catch (e) {}
            }
        }
        activateTab(existingPath);
        return;
    }

    await readAndOpenLocalFile(await fileHandle.getFile(), fileHandle);
}

/** Text of a local file. Not UTF-8 = read-only, since saving as UTF-8 would corrupt it. */
async function readLocalText(file) {
    const bytes = await file.arrayBuffer();
    try {
        return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), readOnly: false };
    } catch (e) {
        return { text: new TextDecoder('windows-1252').decode(bytes), readOnly: true };
    }
}

async function readAndOpenLocalFile(file, fileHandle = null) {
    const ext = file.name.split('.').pop().toLowerCase();
    const isImg = (file.type && file.type.startsWith('image/') && ext !== 'svg') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp'].includes(ext);
    const isPdf = file.type === 'application/pdf' || ext === 'pdf';
    if (isImg || isPdf) {
        const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });
        openLocalFile(file, dataUrl, null, fileHandle);
        return;
    }
    const { text, readOnly } = await readLocalText(file);
    openLocalFile(file, text, null, fileHandle, null, readOnly);
    if (readOnly) showToast(`“${file.name}” não está em UTF-8: aberto só para leitura, para não corromper o arquivo.`, 'error');
}

/** Free tab path for a local file: local://index.php, local://2/index.php, ... */
function localTabPath(name) {
    let path = 'local://' + name;
    for (let n = 2; state.openTabs[path] || localStorage.getItem('kodeweb_dirty_' + path) !== null; n++) {
        path = 'local://' + n + '/' + name;
    }
    return path;
}

function openLocalFile(file, content, overridePath = null, fileHandle = null, initialDirty = null, readOnly = false) {
    const name = file.name;

    if (overridePath) {
        if (state.openTabs[overridePath]) return; // restoring a tab that is already there
    } else {
        // A tab that lost its link to the disk (page reload) is the same file only if the text matches
        for (const existingPath of Object.keys(state.openTabs)) {
            const existingTab = state.openTabs[existingPath];
            if (!existingTab || !existingTab.isLocal || existingTab.isSpecial || existingTab.name !== name || existingTab.fileHandle) continue;
            const current = existingTab.session ? existingTab.session.getValue() : existingTab.localDataUrl;
            if (current !== content) continue;
            if (fileHandle) {
                existingTab.fileHandle = fileHandle;
                if (existingTab.session) {
                    existingTab.session.getUndoManager().markClean();
                    existingTab.isDirty = false;
                    updateTabUI(existingPath);
                }
            }
            activateTab(existingPath);
            return;
        }
    }

    const path = overridePath || localTabPath(name);
    
    const ext = name.split('.').pop().toLowerCase();
    const isImg = (file.type ? (file.type.startsWith('image/') && ext !== 'svg') : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp'].includes(ext)) && (typeof content === 'string' && content.startsWith('data:image/'));
    const isPdf = file.type === 'application/pdf' || ext === 'pdf';
    
    if (isImg || isPdf) {
        state.openTabs[path] = {
            path: path,
            name: name,
            isImage: isImg,
            isPdf: isPdf,
            isDirty: false,
            isLocal: true,
            fileHandle: fileHandle || null,
            localDataUrl: content
        };
        createTabUI(path, name);
        activateTab(path);
        saveTabsState();
        return;
    }
    
    const mode = getAceMode(ext);
    const session = ace.createEditSession(content, mode);
    session.setUndoManager(new ace.UndoManager());
    
    const isDirty = initialDirty !== null ? initialDirty : (!fileHandle && !readOnly);

    state.openTabs[path] = {
        path: path,
        name: name,
        session: session,
        isImage: false,
        isDirty: isDirty,
        isLocal: true,
        readOnly: readOnly,
        fileHandle: fileHandle || null
    };
    
    try {
        localStorage.setItem('kodeweb_dirty_' + path, content);
    } catch (e) {}
    
    createTabUI(path, name);
    activateTab(path);
    updateTabUI(path);
    saveTabsState();
}
