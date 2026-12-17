// app/desktop.js - KodeWeb Desktop: files and folders that Windows sends with "Abrir com".
// The Electron window queues them; here each one is taken and opened. Nothing runs in the browser.

// Only what the previews need: everything else opens as text
const DESKTOP_MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    ico: 'image/x-icon', bmp: 'image/bmp', pdf: 'application/pdf'
};

/**
 * Same shape as a FileSystemFileHandle, so local tabs open and save the same way as in the PWA.
 * The desktop only reads and writes files that were opened through it.
 */
function desktopFileHandle(path, name) {
    const bridge = window.kodewebDesktop;
    if (!bridge || typeof bridge.readFile !== 'function') return null;
    return {
        kind: 'file',
        name,
        desktopPath: path,
        async getFile() {
            const res = await bridge.readFile(path);
            if (!res.ok) throw new Error(res.error);
            return new File([res.data], name, { type: DESKTOP_MIME[name.split('.').pop().toLowerCase()] || '' });
        },
        async createWritable() {
            let content = '';
            return {
                async write(text) { content += text; },
                async close() {
                    const res = await bridge.writeFile(path, content);
                    if (!res.ok) throw new Error(res.error);
                }
            };
        },
        async isSameEntry(other) {
            return !!other && kwWsKey(other.desktopPath) === kwWsKey(path);
        }
    };
}

/** Inside the workspace it is a normal tab (Git, search, .editorconfig); outside, a local one. */
async function desktopOpenFile(file) {
    const fd = new FormData();
    fd.append('action', 'file_locate');
    fd.append('abs_path', file.path);
    let located = null;
    try {
        const res = await fetch(getApiUrl('file_locate'), { method: 'POST', body: fd });
        const data = await res.json();
        if (data.success) located = data;
    } catch (e) {}
    if (located) await openFile(located.path, located.name);
    else await processLocalFileHandle(desktopFileHandle(file.path, file.name));
}

async function desktopOpenFolder(path) {
    const before = (await kwWsCall('list')).workspaces;
    const active = before.find(w => w.is_active);
    let target = before.find(w => kwWsKey(w.path) === kwWsKey(path));
    if (!target) {
        const added = await kwWsCall('add', { name: '', path });
        target = added.workspaces.find(w => kwWsKey(w.path) === kwWsKey(added.path));
    }
    if (!target || target.is_active) return;
    if (!state.workspaceRoot && active) state.workspaceRoot = active.path;
    await kwWsUse(target);
}

async function desktopTakeLaunches() {
    desktopTakeLaunches.again = true; // also covers one that arrives while the loop is ending
    if (desktopTakeLaunches.running) return;
    desktopTakeLaunches.running = true;
    try {
        // While the workspace changes the page is about to reload: the rest waits for the next one
        while (desktopTakeLaunches.again && !window.__kwSwitchingWorkspace) {
            desktopTakeLaunches.again = false;
            const item = await window.kodewebDesktop.takeLaunch();
            if (!item) continue;
            desktopTakeLaunches.again = true;
            try {
                if (item.type === 'folder') await desktopOpenFolder(item.path);
                else await desktopOpenFile(item);
            } catch (err) {
                showToast(`Não foi possível abrir “${item.name}”: ${err.message}`, 'error');
            }
        }
    } finally {
        desktopTakeLaunches.running = false;
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!window.kodewebDesktop || typeof window.kodewebDesktop.takeLaunch !== 'function') return;
    await window.__kwTabsReady;
    window.kodewebDesktop.onLaunch(desktopTakeLaunches);
    desktopTakeLaunches();
});
