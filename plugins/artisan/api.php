<?php
// Artisan e rotas: runs php artisan in a Laravel project of the workspace.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

/** Laravel project (folder with an artisan file), relative to the workspace. */
$artisan_project = function () {
    $rel = trim(str_replace('\\', '/', (string)($_POST['project'] ?? '')), '/');
    $abs = get_absolute_path($rel);
    if (!is_file($abs . DIRECTORY_SEPARATOR . 'artisan')) throw new Exception('Projeto Laravel não encontrado.');
    return $abs;
};

/** php artisan <args> in the project folder, with a time limit. */
$artisan_run = function ($abs, array $args, $timeout) {
    if (!kw_can_exec()) throw new Exception('A hospedagem não permite rodar comandos (exec).');
    $win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
    $parts = array_map('escapeshellarg', array_merge(['artisan'], $args));
    $cmd = ($win ? 'cd /d ' : 'cd ') . escapeshellarg($abs) . ' && ' . escapeshellarg(kw_php_cli()) . ' ' . implode(' ', $parts);
    $start = microtime(true);
    $out = run_with_timeout($cmd, $timeout, $timedOut);
    if (!mb_check_encoding($out, 'UTF-8')) $out = mb_convert_encoding($out, 'UTF-8', $win ? 'CP850' : 'ISO-8859-1');
    // Colors would come as escape codes.
    $out = preg_replace('/\e\[[\d;]*[A-Za-z]/', '', $out);
    return ['output' => $out, 'timed_out' => $timedOut, 'seconds' => round(microtime(true) - $start, 1)];
};

/** Splits a command line like a shell would: spaces, with "quoted" and 'quoted' parts. */
$artisan_split = function ($line) {
    preg_match_all('/"((?:\\\\.|[^"\\\\])*)"|\'([^\']*)\'|(\S+)/', $line, $m, PREG_SET_ORDER);
    $args = [];
    foreach ($m as $p) {
        if (isset($p[3]) && $p[3] !== '') $args[] = $p[3];
        elseif (isset($p[2]) && $p[2] !== '') $args[] = $p[2];
        else $args[] = stripcslashes($p[1] ?? '');
    }
    return $args;
};

$timeout = max(10, min(600, (int)($plugin_settings['timeout'] ?? 120)));

switch ($action) {
    case 'projects':
        $root = rtrim(WORKSPACE_ROOT, '/\\');
        $found = [];
        if (is_file($root . '/artisan')) $found[] = '';
        foreach (glob($root . '/*', GLOB_ONLYDIR) ?: [] as $dir) {
            if (is_file($dir . '/artisan')) $found[] = basename($dir);
            else foreach (glob($dir . '/*/artisan') ?: [] as $a) if (is_file($a)) $found[] = basename($dir) . '/' . basename(dirname($a));
        }
        return ['projects' => $found, 'workspace' => basename($root)];

    case 'run':
        $abs = $artisan_project();
        $line = trim((string)($_POST['command'] ?? ''));
        $line = preg_replace('/^(php\s+)?artisan\s+/i', '', $line);
        if ($line === '') throw new Exception('Digite um comando do Artisan.');
        $args = $artisan_split($line);
        if (!in_array('--no-interaction', $args, true) && !in_array('-n', $args, true)) $args[] = '--no-interaction';
        return $artisan_run($abs, $args, $timeout);

    case 'routes':
        $abs = $artisan_project();
        $res = $artisan_run($abs, ['route:list', '--json', '--no-interaction'], $timeout);
        $json = $res['output'];
        $startJson = strpos($json, '[');
        $routes = $startJson === false ? null : json_decode(substr($json, $startJson), true);
        if (!is_array($routes)) throw new Exception('route:list não devolveu JSON: ' . mb_substr(trim($res['output']), 0, 400));
        $out = [];
        foreach ($routes as $r) {
            $out[] = [
                'method' => $r['method'] ?? '',
                'uri' => $r['uri'] ?? '',
                'name' => $r['name'] ?? '',
                'action' => $r['action'] ?? '',
                'middleware' => is_array($r['middleware'] ?? null) ? implode(', ', $r['middleware']) : ($r['middleware'] ?? ''),
            ];
        }
        return ['routes' => $out, 'seconds' => $res['seconds']];

    case 'locate':
        // "App\Http\Controllers\UserController@index" (or a class, for __invoke / Livewire) → file and line.
        $abs = $artisan_project();
        $target = (string)($_POST['target'] ?? '');
        if (!preg_match('/^\\\\?([A-Za-z_][\w\\\\]*)(?:@(\w+))?$/', $target, $m)) throw new Exception('Esta rota não aponta para uma classe (closure ou view).');
        $class = $m[1];
        $method = $m[2] ?? '__invoke';
        $composer = json_decode((string)@file_get_contents($abs . '/composer.json'), true) ?: [];
        $psr4 = array_merge($composer['autoload']['psr-4'] ?? [], $composer['autoload-dev']['psr-4'] ?? []);
        uksort($psr4, function ($a, $b) { return strlen($b) - strlen($a); });
        $file = null;
        foreach ($psr4 as $prefix => $dirs) {
            if (strpos($class, rtrim($prefix, '\\') . '\\') !== 0) continue;
            $tail = str_replace('\\', '/', substr($class, strlen(rtrim($prefix, '\\')) + 1)) . '.php';
            foreach ((array)$dirs as $d) {
                $candidate = $abs . '/' . trim($d, '/') . '/' . $tail;
                if (is_file($candidate)) { $file = $candidate; break 2; }
            }
        }
        if (!$file) throw new Exception("Não achei o arquivo de $class no projeto (pode estar no vendor).");
        // The method, else the class line (Livewire components and classes without __invoke).
        $line = 1;
        $classLine = null;
        $short = preg_quote(substr(strrchr('\\' . $class, '\\'), 1), '/');
        foreach (preg_split('/\r\n|\n|\r/', (string)file_get_contents($file)) as $i => $text) {
            if (preg_match('/function\s+&?' . preg_quote($method, '/') . '\s*\(/i', $text)) { $line = $i + 1; $classLine = null; break; }
            if ($classLine === null && preg_match('/^\s*(?:final\s+|abstract\s+|readonly\s+)*class\s+' . $short . '\b/', $text)) $classLine = $i + 1;
        }
        if ($line === 1 && $classLine) $line = $classLine;
        return ['path' => str_replace('\\', '/', get_relative_path($file)), 'line' => $line];

    default:
        throw new Exception("Ação desconhecida: $action");
}
