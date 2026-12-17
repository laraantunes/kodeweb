<?php
// Logs ao vivo: lists the log files it can read and returns what was appended to one.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

/**
 * Logs the plugin may read. Ids are resolved here on every call, so the browser can never
 * ask for an arbitrary path.
 */
$live_logs_sources = function () use ($plugin_settings) {
    $sources = [];
    $add = function ($id, $label, $path, $group) use (&$sources) {
        if (is_file($path) && is_readable($path)) {
            $sources[$id] = ['id' => $id, 'label' => $label, 'path' => $path, 'group' => $group, 'size' => filesize($path), 'mtime' => filemtime($path)];
        }
    };

    // Laravel projects: the workspace itself and its folders (storage/logs/*.log, newest first).
    $root = rtrim(WORKSPACE_ROOT, '/\\');
    $dirs = array_merge([$root], glob($root . '/*', GLOB_ONLYDIR) ?: []);
    foreach ($dirs as $dir) {
        $logs = glob($dir . '/storage/logs/*.log') ?: [];
        usort($logs, function ($a, $b) { return filemtime($b) - filemtime($a); });
        foreach (array_slice($logs, 0, 6) as $log) {
            $rel = str_replace('\\', '/', get_relative_path($log));
            $project = $dir === $root ? basename($root) : basename($dir);
            $add('w:' . $rel, $project . ' › ' . basename($log), $log, 'Projetos');
        }
    }

    // Extra files from the settings (relative to the workspace).
    foreach (preg_split('/\r\n|\n|\r/', (string)($plugin_settings['extra'] ?? '')) as $line) {
        $line = trim($line);
        if ($line === '') continue;
        try {
            $abs = get_absolute_path($line);
        } catch (Exception $e) {
            continue;
        }
        $add('w:' . str_replace('\\', '/', $line), $line, $abs, 'Outros arquivos');
    }

    // Server logs.
    $phpLog = ini_get('error_log');
    if ($phpLog && $phpLog !== 'syslog') $add('s:php', 'PHP (error_log)', $phpLog, 'Servidor');
    $apache = [];
    if (defined('PHP_BINARY') && stripos(basename((string)PHP_BINARY), 'httpd') === 0) {
        $apache[] = dirname(PHP_BINARY, 2) . DIRECTORY_SEPARATOR . 'logs' . DIRECTORY_SEPARATOR . 'error.log'; // XAMPP
    }
    $apache = array_merge($apache, ['/var/log/apache2/error.log', '/var/log/httpd/error_log', '/var/log/nginx/error.log']);
    foreach ($apache as $a) {
        if (is_file($a) && is_readable($a)) {
            $add('s:web', (strpos($a, 'nginx') !== false ? 'Nginx' : 'Apache') . ' (error.log)', $a, 'Servidor');
            break;
        }
    }
    $add('s:kodeweb', 'KodeWeb (kodeweb_error.log)', kw_data_dir() . '/kodeweb_error.log', 'Servidor');
    return $sources;
};

switch ($action) {
    case 'sources':
        $list = array_values(array_map(function ($s) {
            unset($s['path']);
            return $s;
        }, $live_logs_sources()));
        return ['sources' => $list];

    case 'tail':
        $sources = $live_logs_sources();
        $id = (string)($_POST['source'] ?? '');
        if (!isset($sources[$id])) throw new Exception('Log não encontrado (o arquivo pode ter sido apagado).');
        $path = $sources[$id]['path'];
        clearstatcache(true, $path);
        $size = filesize($path);
        $offset = (int)($_POST['offset'] ?? -1);
        $initial = max(16, min(1024, (int)($plugin_settings['initial_kb'] ?? 64))) * 1024;
        $reset = false;
        if ($offset < 0) {
            $start = max(0, $size - $initial);
        } elseif ($offset > $size) {
            // Truncated or rotated: start over from the beginning.
            $start = 0;
            $reset = true;
        } else {
            $start = $offset;
        }
        $max = 512 * 1024;
        $len = min($max, $size - $start);
        $text = '';
        if ($len > 0) {
            $fh = fopen($path, 'rb');
            fseek($fh, $start);
            $text = (string)fread($fh, $len);
            fclose($fh);
        }
        // Only whole lines: a line still being written comes in the next call.
        $cut = strrpos($text, "\n");
        if ($cut === false) {
            $text = $len >= $max ? $text : '';
            $read = strlen($text);
        } else {
            $text = substr($text, 0, $cut + 1);
            $read = $cut + 1;
        }
        // Starting in the middle of the file: drop the partial first line.
        if ($offset < 0 && $start > 0) {
            $nl = strpos($text, "\n");
            $text = $nl === false ? '' : substr($text, $nl + 1);
        }
        if (!mb_check_encoding($text, 'UTF-8')) {
            $text = mb_convert_encoding($text, 'UTF-8', 'ISO-8859-1');
        }
        return [
            'text' => $text,
            'offset' => $start + $read,
            'size' => $size,
            'reset' => $reset,
            'skipped' => $offset < 0 && $start > 0,
            'more' => $start + $read < $size,
        ];

    default:
        throw new Exception("Ação desconhecida: $action");
}
