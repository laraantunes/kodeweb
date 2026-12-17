<?php
// Composer e npm: dependencies, outdated packages and scripts of a project.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

$win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
$timeout = max(20, min(900, (int)($plugin_settings['timeout'] ?? 300)));

$deps_project = function () {
    $rel = trim(str_replace('\\', '/', (string)($_POST['project'] ?? '')), '/');
    $abs = get_absolute_path($rel);
    if (!is_dir($abs) || (!is_file($abs . '/composer.json') && !is_file($abs . '/package.json'))) {
        throw new Exception('Projeto sem composer.json nem package.json.');
    }
    return $abs;
};

$read_json = function ($file) {
    if (!is_file($file)) return null;
    $data = json_decode((string)file_get_contents($file), true);
    return is_array($data) ? $data : null;
};

/** The composer command: the composer.phar next to composer(.bat) through the IDE's php, else "composer". */
$composer_cmd = function () use ($win) {
    $env = getenv('KODEWEB_COMPOSER');
    if ($env) return escapeshellarg($env);
    if (!kw_can_exec()) return null;
    $out = [];
    @exec(($win ? 'where composer 2>NUL' : 'command -v composer 2>/dev/null'), $out, $code);
    foreach ($out as $path) {
        $phar = dirname(trim($path)) . DIRECTORY_SEPARATOR . 'composer.phar';
        if (is_file($phar)) return escapeshellarg(kw_php_cli()) . ' ' . escapeshellarg($phar);
        // composer installed as a phar named "composer" (Linux)
        if (!$win && is_file(trim($path)) && strpos((string)@file_get_contents(trim($path), false, null, 0, 200), 'php') !== false) {
            return escapeshellarg(kw_php_cli()) . ' ' . escapeshellarg(trim($path));
        }
    }
    return $out ? 'composer' : null;
};

$npm_cmd = function () use ($win) {
    if (!kw_can_exec()) return null;
    return kw_has_program('npm') ? ($win ? 'npm.cmd' : 'npm') : null;
};

/** Runs a command in the project folder. Apache running as a service may have no HOME. */
$deps_run = function ($abs, $cmd) use ($win, $timeout) {
    if (!kw_can_exec()) throw new Exception('A hospedagem não permite rodar comandos (exec).');
    $envs = [];
    if (!getenv('COMPOSER_HOME') && !getenv('HOME') && !getenv('APPDATA')) {
        $envs['COMPOSER_HOME'] = kw_plugin_data_dir('deps') . '/composer';
    }
    $envs['COMPOSER_NO_INTERACTION'] = '1';
    $envs['NO_COLOR'] = '1';
    $envs['npm_config_color'] = 'false';
    $prefix = '';
    foreach ($envs as $k => $v) {
        $prefix .= $win ? 'set "' . $k . '=' . str_replace('"', '', $v) . '" && ' : $k . '=' . escapeshellarg($v) . ' ';
    }
    $full = ($win ? 'cd /d ' : 'cd ') . escapeshellarg($abs) . ' && ' . $prefix . $cmd;
    $start = microtime(true);
    $out = run_with_timeout($full, $timeout, $timedOut);
    if (!mb_check_encoding($out, 'UTF-8')) $out = mb_convert_encoding($out, 'UTF-8', $win ? 'CP850' : 'ISO-8859-1');
    $out = preg_replace('/\e\[[\d;?]*[A-Za-z]/', '', $out);
    return ['output' => $out, 'timed_out' => $timedOut, 'seconds' => round(microtime(true) - $start, 1)];
};

/** The JSON part of a command output (composer and npm print warnings around it). */
$json_from = function ($text) {
    $a = strpos($text, '{');
    $b = strrpos($text, '}');
    if ($a === false || $b === false) return null;
    $data = json_decode(substr($text, $a, $b - $a + 1), true);
    return is_array($data) ? $data : null;
};

$installed_npm = function ($abs, $name) use ($read_json) {
    $pkg = $read_json($abs . '/node_modules/' . $name . '/package.json');
    return $pkg['version'] ?? null;
};

switch ($action) {
    case 'projects':
        $root = rtrim(WORKSPACE_ROOT, '/\\');
        $found = [];
        $check = function ($dir, $rel) use (&$found) {
            if (is_file($dir . '/composer.json') || is_file($dir . '/package.json')) $found[] = $rel;
        };
        $check($root, '');
        $skip = ['vendor', 'node_modules', 'storage', '.git'];
        foreach (glob($root . '/*', GLOB_ONLYDIR) ?: [] as $dir) {
            $name = basename($dir);
            if (in_array($name, $skip, true)) continue;
            $check($dir, $name);
            foreach (glob($dir . '/*', GLOB_ONLYDIR) ?: [] as $sub) {
                if (!in_array(basename($sub), $skip, true)) $check($sub, $name . '/' . basename($sub));
            }
        }
        return ['projects' => $found, 'workspace' => basename($root)];

    case 'info':
        $abs = $deps_project();
        $out = ['composer' => null, 'npm' => null];
        $cj = $read_json($abs . '/composer.json');
        if ($cj) {
            $locked = [];
            $lock = $read_json($abs . '/composer.lock');
            foreach (array_merge($lock['packages'] ?? [], $lock['packages-dev'] ?? []) as $p) {
                $locked[strtolower($p['name'])] = $p['version'] ?? null;
            }
            $list = [];
            foreach (['require' => false, 'require-dev' => true] as $key => $dev) {
                foreach (($cj[$key] ?? []) as $name => $constraint) {
                    $platform = $name === 'php' || strpos($name, 'ext-') === 0 || strpos($name, 'lib-') === 0;
                    $list[] = ['name' => $name, 'constraint' => $constraint, 'installed' => $platform ? null : ($locked[strtolower($name)] ?? null), 'dev' => $dev, 'platform' => $platform];
                }
            }
            $scripts = [];
            foreach (($cj['scripts'] ?? []) as $name => $body) {
                if (strpos($name, 'pre-') === 0 || strpos($name, 'post-') === 0) continue; // event hooks
                $scripts[] = ['name' => $name, 'body' => is_array($body) ? implode(' && ', array_map('strval', $body)) : (string)$body];
            }
            $out['composer'] = [
                'name' => $cj['name'] ?? '', 'packages' => $list, 'scripts' => $scripts,
                'has_lock' => is_file($abs . '/composer.lock'), 'has_vendor' => is_dir($abs . '/vendor'),
                'tool' => $composer_cmd() !== null,
            ];
        }
        $pj = $read_json($abs . '/package.json');
        if ($pj) {
            $list = [];
            foreach (['dependencies' => false, 'devDependencies' => true] as $key => $dev) {
                foreach (($pj[$key] ?? []) as $name => $constraint) {
                    $list[] = ['name' => $name, 'constraint' => $constraint, 'installed' => $installed_npm($abs, $name), 'dev' => $dev, 'platform' => false];
                }
            }
            $scripts = [];
            foreach (($pj['scripts'] ?? []) as $name => $body) $scripts[] = ['name' => $name, 'body' => (string)$body];
            $out['npm'] = [
                'name' => $pj['name'] ?? '', 'packages' => $list, 'scripts' => $scripts,
                'has_lock' => is_file($abs . '/package-lock.json'), 'has_vendor' => is_dir($abs . '/node_modules'),
                'tool' => $npm_cmd() !== null,
            ];
        }
        return $out;

    case 'outdated':
        $abs = $deps_project();
        $tool = $_POST['tool'] ?? '';
        $rows = [];
        if ($tool === 'composer') {
            $c = $composer_cmd();
            if (!$c) throw new Exception('O composer não foi encontrado no servidor.');
            $res = $deps_run($abs, $c . ' outdated --direct --format=json --no-ansi');
            $data = $json_from($res['output']);
            if (!$data) throw new Exception('O composer não devolveu a lista: ' . mb_substr(trim($res['output']), 0, 500));
            foreach (($data['installed'] ?? []) as $p) {
                $rows[$p['name']] = ['latest' => $p['latest'] ?? '', 'status' => $p['latest-status'] ?? '', 'abandoned' => !empty($p['abandoned'])];
            }
        } elseif ($tool === 'npm') {
            $n = $npm_cmd();
            if (!$n) throw new Exception('O npm não foi encontrado no servidor.');
            $res = $deps_run($abs, $n . ' outdated --json');
            $data = trim($res['output']) === '' ? [] : $json_from($res['output']);
            if ($data === null) throw new Exception('O npm não devolveu a lista: ' . mb_substr(trim($res['output']), 0, 500));
            foreach ($data as $name => $p) {
                $p = isset($p[0]) ? $p[0] : $p; // workspaces return a list
                $rows[$name] = ['latest' => $p['latest'] ?? '', 'wanted' => $p['wanted'] ?? '', 'status' => ''];
            }
        } else {
            throw new Exception('Ferramenta desconhecida.');
        }
        return ['outdated' => (object)$rows, 'seconds' => $res['seconds'], 'timed_out' => $res['timed_out']];

    case 'run':
        $abs = $deps_project();
        $tool = $_POST['tool'] ?? '';
        $what = (string)($_POST['what'] ?? '');
        $script = (string)($_POST['script'] ?? '');
        if ($tool === 'composer') {
            $c = $composer_cmd();
            if (!$c) throw new Exception('O composer não foi encontrado no servidor.');
            $cj = $read_json($abs . '/composer.json') ?: [];
            if ($what === 'script') {
                if (!array_key_exists($script, $cj['scripts'] ?? [])) throw new Exception('Script não encontrado no composer.json.');
                $cmd = $c . ' run-script ' . escapeshellarg($script) . ' --no-ansi';
            } elseif (in_array($what, ['install', 'update', 'dump-autoload', 'validate', 'audit'], true)) {
                $cmd = $c . ' ' . $what . ' --no-ansi' . ($what === 'install' || $what === 'update' ? ' --no-progress' : '');
                if ($what === 'update' && !empty($_POST['package'])) {
                    if (!preg_match('/^[a-z0-9_.\-]+\/[a-z0-9_.\-]+$/i', $_POST['package'])) throw new Exception('Pacote inválido.');
                    $cmd = $c . ' update ' . escapeshellarg($_POST['package']) . ' --with-dependencies --no-ansi --no-progress';
                }
            } else {
                throw new Exception('Comando não permitido.');
            }
        } elseif ($tool === 'npm') {
            $n = $npm_cmd();
            if (!$n) throw new Exception('O npm não foi encontrado no servidor.');
            $pj = $read_json($abs . '/package.json') ?: [];
            if ($what === 'script') {
                if (!array_key_exists($script, $pj['scripts'] ?? [])) throw new Exception('Script não encontrado no package.json.');
                $cmd = $n . ' run ' . escapeshellarg($script);
            } elseif (in_array($what, ['install', 'update', 'audit'], true)) {
                $cmd = $n . ' ' . $what . ($what === 'audit' ? '' : ' --no-fund --no-audit');
                if ($what === 'update' && !empty($_POST['package'])) {
                    if (!preg_match('/^(@[a-z0-9_.\-]+\/)?[a-z0-9_.\-]+$/i', $_POST['package'])) throw new Exception('Pacote inválido.');
                    $cmd = $n . ' update ' . escapeshellarg($_POST['package']) . ' --no-fund --no-audit';
                }
            } else {
                throw new Exception('Comando não permitido.');
            }
        } else {
            throw new Exception('Ferramenta desconhecida.');
        }
        return $deps_run($abs, $cmd);

    default:
        throw new Exception("Ação desconhecida: $action");
}
