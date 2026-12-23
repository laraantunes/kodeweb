<?php
// Enviar alterados: compares a workspace folder with what was last sent (a manifest of
// mtime/size per file, in data/plugins/deploy_changed) or with a git commit, and uploads
// the chosen files through a saved FTP/SFTP connection.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }
require_once $rootDir . '/api/remote_fs.php';

$profile_id = (string)($_POST['profile'] ?? '');
if (!preg_match('/^[a-z0-9_]{1,40}$/i', $profile_id)) throw new Exception('Perfil inválido.');
$manifest_file = $plugin_data_dir . '/manifest_' . $profile_id . '.json';

$local_rel = trim(str_replace('\\', '/', (string)($_POST['local_dir'] ?? '')), '/');
$local_abs = get_absolute_path($local_rel);
if (!is_dir($local_abs)) throw new Exception('A pasta local "' . $local_rel . '" não existe no workspace.');

$load_manifest = function () use ($manifest_file) {
    if (!is_file($manifest_file)) return null;
    $m = json_decode((string)file_get_contents($manifest_file), true);
    return is_array($m) ? $m : null;
};
$save_manifest = function (array $m) use ($manifest_file) {
    $m['updated_at'] = date('c');
    file_put_contents($manifest_file, json_encode($m, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
};

/** Ignore rules: a name (".git"), a glob on the name ("*.log") or a path from the folder
 *  ("storage/logs/*", or "/config.php" with a leading slash for something at the top). */
$ignore = array_values(array_filter(array_map('trim', preg_split('/\r\n|\n|\r|,/', (string)($_POST['ignore'] ?? '')))));
$is_ignored = function ($rel) use ($ignore) {
    $name = basename($rel);
    foreach ($ignore as $raw) {
        $anchored = $raw[0] === '/';
        $pat = trim($raw, '/');
        if ($pat === '') continue;
        if (!$anchored && strpos($pat, '/') === false) {
            if (fnmatch($pat, $name)) return true;
            // a folder name anywhere in the path
            foreach (explode('/', $rel) as $seg) if (fnmatch($pat, $seg)) return true;
        } elseif (fnmatch($pat, $rel) || strpos($rel . '/', $pat . '/') === 0) {
            return true;
        }
    }
    return false;
};

/** Every file of the folder: rel => [mtime, size]. */
$scan = function () use ($local_abs, $is_ignored) {
    $files = [];
    $stack = [''];
    while ($stack) {
        $sub = array_pop($stack);
        $dir = $local_abs . ($sub === '' ? '' : DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $sub));
        foreach (@scandir($dir) ?: [] as $item) {
            if ($item === '.' || $item === '..') continue;
            $rel = $sub === '' ? $item : $sub . '/' . $item;
            if ($is_ignored($rel)) continue;
            $abs = $dir . DIRECTORY_SEPARATOR . $item;
            if (is_link($abs)) continue;
            if (is_dir($abs)) {
                $stack[] = $rel;
            } else {
                $files[$rel] = [filemtime($abs), filesize($abs)];
                if (count($files) > 50000) throw new Exception('Pasta grande demais (mais de 50 mil arquivos). Ajuste a lista de ignorados.');
            }
        }
    }
    ksort($files);
    return $files;
};

/** Relative path sent by the browser: no "..", no absolute paths. */
$safe_rel = function ($rel) {
    $rel = trim(str_replace('\\', '/', (string)$rel), '/');
    if ($rel === '' || preg_match('#(^|/)\.\.?(/|$)#', $rel) || strpos($rel, "\0") !== false) throw new Exception('Caminho inválido: ' . $rel);
    return $rel;
};

switch ($action) {
    case 'scan':
        $mode = $_POST['mode'] ?? 'last';
        $current = $scan();
        $changes = [];
        if ($mode === 'commit') {
            if (!kw_can_exec()) throw new Exception('A hospedagem não permite rodar comandos (exec), e o git precisa deles.');
            $commit = trim((string)($_POST['commit'] ?? ''));
            if (!preg_match('#^[A-Za-z0-9_][A-Za-z0-9_./~^@{}-]{0,99}$#', $commit)) throw new Exception('Commit ou tag inválido.');
            $git = 'git -C ' . escapeshellarg($local_abs) . ' ';
            $out = run_with_timeout($git . 'diff --name-status --no-renames --relative -z ' . escapeshellarg($commit) . ' --', 60, $t1);
            if (preg_match('/^(fatal|error):/m', $out)) throw new Exception('git: ' . trim($out));
            $parts = explode("\0", rtrim($out, "\0"));
            for ($i = 0; $i + 1 < count($parts); $i += 2) {
                $status = $parts[$i][0] ?? '';
                $rel = str_replace('\\', '/', $parts[$i + 1]);
                if ($is_ignored($rel)) continue;
                if ($status === 'D') $changes[$rel] = 'D';
                elseif (isset($current[$rel])) $changes[$rel] = $status === 'A' ? 'A' : 'M';
            }
            $untracked = run_with_timeout($git . 'ls-files --others --exclude-standard -z', 60, $t2);
            foreach (array_filter(explode("\0", $untracked)) as $rel) {
                $rel = str_replace('\\', '/', $rel);
                if (isset($current[$rel])) $changes[$rel] = 'A';
            }
            $first = false;
        } elseif ($mode === 'all') {
            // Resend: the whole folder; 'S' is what the record says is already on the server.
            $manifest = $load_manifest();
            $first = $manifest === null;
            $sent = $manifest['files'] ?? [];
            foreach ($current as $rel => $info) {
                $changes[$rel] = !isset($sent[$rel]) ? 'A' : ($sent[$rel] === $info ? 'S' : 'M');
            }
        } else {
            $manifest = $load_manifest();
            $first = $manifest === null;
            $sent = $manifest['files'] ?? [];
            foreach ($current as $rel => $info) {
                if (!isset($sent[$rel])) $changes[$rel] = 'A';
                elseif ($sent[$rel][0] !== $info[0] || $sent[$rel][1] !== $info[1]) $changes[$rel] = 'M';
            }
            foreach ($sent as $rel => $info) {
                // Ignored after it was sent: left alone on the server, not listed for deletion.
                if (!isset($current[$rel]) && !$is_ignored($rel)) $changes[$rel] = 'D';
            }
        }
        ksort($changes);
        $list = [];
        foreach ($changes as $rel => $st) {
            $list[] = ['path' => $rel, 'status' => $st, 'size' => $current[$rel][1] ?? 0, 'mtime' => $current[$rel][0] ?? 0];
        }
        $manifest = $manifest ?? $load_manifest();
        return [
            'changes' => $list,
            'first' => $first,
            'total' => count($current),
            'last_sent' => $manifest['updated_at'] ?? null,
        ];

    case 'upload':
        // One batch: files to send and files to delete on the server.
        $conn = get_ftp_connection((string)($_POST['connection_id'] ?? ''));
        $remote_dir = '/' . trim(str_replace('\\', '/', (string)($_POST['remote_dir'] ?? '')), '/');
        if (preg_match('#(^|/)\.\.(/|$)#', $remote_dir)) throw new Exception('Pasta remota inválida.');
        $send = json_decode((string)($_POST['send'] ?? '[]'), true) ?: [];
        $delete = json_decode((string)($_POST['delete'] ?? '[]'), true) ?: [];
        if (count($send) + count($delete) > 200) throw new Exception('Lote grande demais.');
        @set_time_limit(300);

        $fs = connect_remote_fs($conn);
        $manifest = $load_manifest() ?? ['files' => []];
        $created = [];
        $results = [];
        foreach ($send as $rel) {
            $rel = $safe_rel($rel);
            $abs = $local_abs . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $rel);
            $remote = rtrim($remote_dir, '/') . '/' . $rel;
            if (!is_file($abs)) {
                $results[] = ['path' => $rel, 'ok' => false, 'error' => 'Não existe mais no workspace.'];
                continue;
            }
            $dir = dirname($remote);
            if ($dir !== '/' && $dir !== '.') remote_mkdir_p($fs, $dir, $created);
            $ok = (bool)$fs->upload($remote, $abs);
            if ($ok) {
                clearstatcache(true, $abs);
                $manifest['files'][$rel] = [filemtime($abs), filesize($abs)];
            }
            $results[] = ['path' => $rel, 'ok' => $ok, 'error' => $ok ? null : 'Falha ao enviar.'];
        }
        foreach ($delete as $rel) {
            $rel = $safe_rel($rel);
            $ok = (bool)$fs->deleteFile(rtrim($remote_dir, '/') . '/' . $rel);
            // Already gone on the server counts as done.
            if ($ok || !$fs->isFile(rtrim($remote_dir, '/') . '/' . $rel)) {
                unset($manifest['files'][$rel]);
                $ok = true;
            }
            $results[] = ['path' => $rel, 'ok' => $ok, 'deleted' => true, 'error' => $ok ? null : 'Falha ao apagar.'];
        }
        $fs->close();
        $save_manifest($manifest);
        return ['results' => $results];

    case 'mark':
        // "The server already has all of this": records the current state as sent.
        $save_manifest(['files' => $scan()]);
        return ['marked' => true];

    case 'forget':
        @unlink($manifest_file);
        return ['forgotten' => true];

    default:
        throw new Exception("Ação desconhecida: $action");
}
