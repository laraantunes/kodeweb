// 1. Initialize Ace Editor
function initAceEditor() {
    state.editor = ace.edit("editor");
    let theme = window.EDITOR_THEME || "dracula";
    if (theme === 'darcula') theme = 'dracula';
    state.editor.setTheme("ace/theme/" + theme);
    state.editor.setOptions({
        enableBasicAutocompletion: true,
        enableLiveAutocompletion: true,
        showPrintMargin: false
    });
    applyEditorPrefs();
    
    // Add Save Command
    state.editor.commands.addCommand({
        name: 'save',
        bindKey: { win: 'Ctrl-S', mac: 'Command-S' },
        exec: function(editor) {
            saveActiveFile();
        }
    });

    // Add Save As Command
    state.editor.commands.addCommand({
        name: 'saveAs',
        bindKey: { win: 'Ctrl-Shift-S', mac: 'Command-Shift-S' },
        exec: function(editor) {
            if (typeof openSaveAsModal === 'function') {
                openSaveAsModal();
            }
        }
    });

    // Add Close Tab Command
    state.editor.commands.addCommand({
        name: 'closeTab',
        bindKey: { win: 'Alt-W', mac: 'Option-W' },
        exec: function(editor) {
            if (state.activeTabPath) {
                closeTab(state.activeTabPath);
            }
        }
    });
    
    // Add Next/Prev Tab Commands
    state.editor.commands.addCommand({
        name: 'nextTab',
        bindKey: { win: 'Alt-.', mac: 'Option-.' },
        exec: function(editor) {
            cycleTabs(1);
        }
    });
    
    state.editor.commands.addCommand({
        name: 'prevTab',
        bindKey: { win: 'Alt-,', mac: 'Option-,' },
        exec: function(editor) {
            cycleTabs(-1);
        }
    });

    // Add Global Search Command
    state.editor.commands.addCommand({
        name: 'reopenClosedTab',
        // Chrome keeps Ctrl+Shift+T for itself (it only reaches the page in the installed app).
        bindKey: { win: 'Ctrl-Shift-T|Alt-Shift-T', mac: 'Command-Shift-T|Option-Shift-T' },
        exec: function(editor) {
            reopenClosedTab();
        }
    });

    state.editor.commands.addCommand({
        name: 'contentSearch',
        bindKey: { win: 'Ctrl-Shift-F', mac: 'Command-Shift-F' },
        exec: function(editor) {
            openContentSearch();
        }
    });

    state.editor.commands.addCommand({
        name: 'globalSearch',
        bindKey: { win: 'Ctrl-P', mac: 'Command-P' },
        exec: function(editor) {
            toggleGlobalSearchModal();
        }
    });

    // Command palette (plugins add their commands). Overrides Ace's own Ctrl+Shift+P ("select to matching").
    state.editor.commands.addCommand({
        name: 'commandPalette',
        bindKey: { win: 'Ctrl-Shift-P', mac: 'Command-Shift-P' },
        exec: function(editor) {
            openCommandPalette();
        }
    });

    // Add Escape Command to close modals and search box
    state.editor.commands.addCommand({
        name: 'closeModalsAndPopups',
        bindKey: { win: 'Esc', mac: 'Esc' },
        exec: function(editor) {
            let closedAny = false;
            document.querySelectorAll('.modal-overlay.active').forEach(modal => {
                modal.classList.remove('active');
                closedAny = true;
            });
            
            const searchEl = document.querySelector('.ace_search');
            if (searchEl && !searchEl.classList.contains('hide')) {
                if (editor.searchBox) {
                    editor.searchBox.hide();
                    editor.focus();
                    closedAny = true;
                }
            }
            
            if (closedAny) {
                return true;
            }
            editor.execCommand('singleSelection');
        },
        readOnly: true
    });

    // Handle Content Changes (Dirty state)
    let dirtySaveTimeout;
    state.editor.on('input', () => {
        if (state.activeTabPath && state.openTabs[state.activeTabPath]) {
            const tab = state.openTabs[state.activeTabPath];
            if (!tab.session) return; // plugin tabs, images and PDFs have no text
            const isClean = tab.session.getUndoManager().isClean();
            
            if (tab.isDirty !== !isClean) {
                tab.isDirty = !isClean;
                updateTabUI(state.activeTabPath);
                if (typeof saveTabsState === 'function') saveTabsState();
            }
            
            // Save dirty state to localStorage
            clearTimeout(dirtySaveTimeout);
            dirtySaveTimeout = setTimeout(() => {
                if (tab.isDirty || tab.isLocal) {
                    localStorage.setItem('kodeweb_dirty_' + tab.path, tab.session.getValue());
                } else {
                    localStorage.removeItem('kodeweb_dirty_' + tab.path);
                }
            }, 500);
        }
        
        // Update Markdown Preview if active
        if (typeof mdPreviewActive !== 'undefined' && mdPreviewActive) {
            if (typeof updateMdPreview === 'function') updateMdPreview();
        }
    });
}

// --- Editor preferences (Opções > Editor) and .editorconfig ---

function editorPrefs() {
    const p = Object.assign({
        font_size: 14,
        font_family: "'Fira Code', monospace",
        tab_size: 4,
        soft_tabs: true,
        wrap: false,
        editorconfig: true,
        show_invisibles: false
    }, window.EDITOR_PREFS || {});
    p.font_size = parseInt(p.font_size, 10) || 14;
    p.tab_size = parseInt(p.tab_size, 10) || 4;
    return p;
}

// Editor-wide options (font, invisibles) and the session settings of every open tab.
function applyEditorPrefs() {
    const p = editorPrefs();
    if (state.editor) {
        state.editor.setOptions({
            fontSize: p.font_size + 'px',
            fontFamily: p.font_family,
            showInvisibles: !!p.show_invisibles
        });
    }
    Object.values(state.openTabs || {}).forEach(tab => applySessionPrefs(tab));
}

// Per-file settings: the user's defaults, then the file's .editorconfig when enabled.
function applySessionPrefs(tab) {
    if (!tab || !tab.session) return;
    const p = editorPrefs();
    let tabSize = p.tab_size;
    let soft = !!p.soft_tabs;
    const ec = (p.editorconfig && tab.editorconfig) || {};
    if (ec.indent_style === 'tab') soft = false;
    if (ec.indent_style === 'space') soft = true;
    const size = parseInt(ec.indent_size === 'tab' ? ec.tab_width : ec.indent_size, 10);
    if (size > 0 && size <= 16) tabSize = size;
    else if (parseInt(ec.tab_width, 10) > 0 && ec.indent_style === 'tab') tabSize = parseInt(ec.tab_width, 10);
    tab.session.setTabSize(tabSize);
    tab.session.setUseSoftTabs(soft);
    tab.session.setUseWrapMode(!!p.wrap);
}

// On save, .editorconfig may ask to trim trailing spaces and end with a newline.
function applyEditorconfigOnSave(tab) {
    const p = editorPrefs();
    const ec = (p.editorconfig && tab && tab.editorconfig) || {};
    if (ec.trim_trailing_whitespace !== 'true' && ec.insert_final_newline !== 'true') return;
    const doc = tab.session.getDocument();
    const original = doc.getValue();
    let text = original;
    const eol = ec.end_of_line === 'crlf' ? '\r\n' : (ec.end_of_line === 'cr' ? '\r' : (original.includes('\r\n') ? '\r\n' : '\n'));
    if (ec.trim_trailing_whitespace === 'true') text = text.replace(/[ \t]+(?=\r?\n|\r|$)/g, '');
    if (ec.insert_final_newline === 'true' && text.length && !/(\r\n|\n|\r)$/.test(text)) text += eol;
    if (text === original) return;
    // Keep the cursor where it was (lines don't change, only their ends).
    const cursor = state.editor && state.editor.getSession() === tab.session ? state.editor.getCursorPosition() : null;
    doc.setValue(text);
    if (cursor) state.editor.moveCursorToPosition(cursor);
}
