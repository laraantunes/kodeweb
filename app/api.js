// Global loading indicator state
window.activeRequests = 0;
const originalFetch = window.fetch;

function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.content : '';
}

function isSameOrigin(url) {
    try {
        return new URL(url, window.location.href).origin === window.location.origin;
    } catch (e) {
        return false;
    }
}

// Actions that add/rename/remove files: the Ctrl+P file index must be rebuilt after them.
const FILE_INDEX_ACTIONS = ['file_create', 'file_rename', 'file_delete', 'file_upload', 'file_save', 'files_replace'];

window.fetch = async function(input, init) {
    init = init || {};
    const method = (init.method || (input && input.method) || 'GET').toUpperCase();
    const url = typeof input === 'string' ? input : (input && input.url) || '';

    // Every POST to this app carries the session's CSRF token.
    if (method === 'POST' && isSameOrigin(url)) {
        const headers = new Headers(init.headers || (input && input.headers) || {});
        headers.set('X-CSRF-Token', getCsrfToken());
        init = Object.assign({}, init, { headers });
    }

    // Polling (plugins) runs in the background without the "Processando..." indicator.
    if (init.kwBackground) return originalFetch.call(this, input, init);

    window.activeRequests++;
    const loader = document.getElementById('global-loading');
    if(loader) loader.style.display = 'inline-flex';
    
    try {
        const response = await originalFetch.call(this, input, init);
        if (method === 'POST' && init.body instanceof FormData && FILE_INDEX_ACTIONS.includes(init.body.get('action'))) {
            if (typeof state !== 'undefined') state.allFiles = null;
        }
        if (response.status === 403 && typeof showToast === 'function') {
            showToast('Sua sessão mudou. Recarregue a página para continuar.', 'error');
        }
        return response;
    } finally {
        window.activeRequests--;
        if(window.activeRequests <= 0) {
            window.activeRequests = 0;
            if(loader) loader.style.display = 'none';
        }
    }
};

function getApiUrl(action) {
    if (!action) return 'api.php';
    const files = ['files_list', 'files_list_recursive', 'file_read', 'file_serve', 'file_save', 'file_create', 'file_upload', 'file_rename', 'file_delete', 'files_search', 'files_replace', 'file_locate'];
    const db = ['db_connections_list', 'db_connection_save', 'db_connection_delete', 'db_query_execute', 'db_list_databases', 'db_list_tables', 'db_table_structure', 'db_column_add', 'db_column_delete', 'db_column_modify', 'db_row_insert', 'db_row_update', 'db_row_delete', 'db_schema'];
    const ftp = ['ftp_connections_list', 'ftp_connection_save', 'ftp_connection_delete', 'ftp_test', 'ftp_list', 'ftp_file_read', 'ftp_file_serve', 'ftp_file_save', 'ftp_transfer_batch_local', 'ftp_transfer_local', 'ftp_transfer_batch_remote', 'ftp_transfer_remote', 'ftp_list_recursive', 'ftp_mkdir', 'ftp_delete', 'ftp_delete_batch', 'ftp_rename', 'ftp_file_upload'];
    const terminal = ['terminal_cmd', 'terminal_complete'];
    const ssh = ['ssh_connections_list', 'ssh_connection_save', 'ssh_connection_delete', 'ssh_test_connection', 'ssh_terminal_cmd', 'ssh_terminal_complete'];
    const user = ['update_user'];
    const git = ['git_repos', 'git_status', 'git_diff', 'git_action', 'git_branches', 'git_blame', 'git_file_versions', 'git_log', 'git_commit_show', 'git_commit_file'];
    const kodeweb = ['status', 'update_kodeweb', 'update_env', 'workspaces', 'get_plugins', 'save_plugins', 'save_plugin_settings', 'save_editor_theme', 'save_interface_theme'];

    if (files.includes(action)) return 'api/files.php';
    if (db.includes(action)) return 'api/db.php';
    if (ftp.includes(action)) return 'api/ftp.php';
    if (terminal.includes(action)) return 'api/terminal.php';
    if (ssh.includes(action)) return 'api/ssh.php';
    if (user.includes(action)) return 'api/user.php';
    if (git.includes(action)) return 'api/git.php';
    if (kodeweb.includes(action)) return 'api/kodeweb.php';
    
    return 'api.php';
}

// app.js - Client-side logic for KodeWeb IDE
