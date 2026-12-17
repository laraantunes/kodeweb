<?php
// .env lado a lado: reads a project's .env and its example file, and can append missing keys.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

$example_name = basename((string)($plugin_settings['example'] ?? '.env.example')) ?: '.env.example';

$env_project = function () {
    $rel = trim(str_replace('\\', '/', (string)($_POST['project'] ?? '')), '/');
    $abs = get_absolute_path($rel);
    if (!is_dir($abs)) throw new Exception('Pasta não encontrada.');
    return [$rel, $abs];
};

/** KEY => [value, line, raw line]. Comments and blank lines are skipped. */
$env_parse = function ($file) {
    $out = [];
    if (!is_file($file)) return null;
    foreach (preg_split('/\r\n|\n|\r/', (string)file_get_contents($file)) as $i => $line) {
        if (!preg_match('/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/', $line, $m)) continue;
        $v = trim($m[2]);
        if ($v !== '' && ($v[0] === '"' || $v[0] === "'")) {
            $q = $v[0];
            $end = strpos($v, $q, 1);
            $v = $end === false ? substr($v, 1) : substr($v, 1, $end - 1);
        } else {
            $v = preg_replace('/\s+#.*$/', '', $v);
        }
        $out[$m[1]] = [$v, $i + 1, $line];
    }
    return $out;
};

switch ($action) {
    case 'projects':
        $root = rtrim(WORKSPACE_ROOT, '/\\');
        $found = [];
        $check = function ($dir, $rel) use (&$found, $example_name) {
            if (is_file($dir . '/.env') || is_file($dir . '/' . $example_name)) $found[] = $rel;
        };
        $check($root, '');
        foreach (glob($root . '/*', GLOB_ONLYDIR) ?: [] as $d) {
            $check($d, basename($d));
            foreach (glob($d . '/*', GLOB_ONLYDIR) ?: [] as $d2) {
                if (in_array(basename($d2), ['vendor', 'node_modules', 'storage'], true)) continue;
                $check($d2, basename($d) . '/' . basename($d2));
            }
        }
        return ['projects' => $found, 'workspace' => basename($root), 'example' => $example_name];

    case 'compare':
        [$rel, $abs] = $env_project();
        $env = $env_parse($abs . '/.env');
        $example = $env_parse($abs . '/' . $example_name);
        if ($env === null && $example === null) throw new Exception("Não há .env nem $example_name nesta pasta.");
        $keys = array_unique(array_merge(array_keys($env ?? []), array_keys($example ?? [])));
        $rows = [];
        foreach ($keys as $k) {
            $e = $env[$k] ?? null;
            $x = $example[$k] ?? null;
            $status = !$e ? 'missing' : (!$x ? 'extra' : ($e[0] === $x[0] ? 'same' : 'diff'));
            $rows[] = [
                'key' => $k, 'status' => $status,
                'env' => $e ? $e[0] : null, 'env_line' => $e ? $e[1] : null,
                'example' => $x ? $x[0] : null, 'example_line' => $x ? $x[1] : null,
            ];
        }
        $base = $rel === '' ? '' : $rel . '/';
        return [
            'rows' => $rows,
            'has_env' => $env !== null,
            'has_example' => $example !== null,
            'env_path' => $base . '.env',
            'example_path' => $base . $example_name,
            'example' => $example_name,
        ];

    case 'add_missing':
        // Appends the example's lines for keys the .env lacks (creates .env from the example if absent).
        [$rel, $abs] = $env_project();
        $example = $env_parse($abs . '/' . $example_name);
        if ($example === null) throw new Exception("Não há $example_name nesta pasta.");
        $envFile = $abs . '/.env';
        if (!is_file($envFile)) {
            if (!copy($abs . '/' . $example_name, $envFile)) throw new Exception('Não foi possível criar o .env.');
            return ['created' => true, 'added' => count($example)];
        }
        $env = $env_parse($envFile) ?? [];
        $want = json_decode((string)($_POST['keys'] ?? '[]'), true) ?: [];
        $lines = [];
        foreach ($want as $k) {
            if (isset($example[$k]) && !isset($env[$k])) $lines[] = $example[$k][2];
        }
        if (!$lines) return ['added' => 0];
        $current = (string)file_get_contents($envFile);
        $eol = strpos($current, "\r\n") !== false ? "\r\n" : "\n";
        $prefix = ($current === '' || substr($current, -1) === "\n") ? '' : $eol;
        file_put_contents($envFile, $current . $prefix . $eol . '# Vindas do ' . $example_name . ' (KodeWeb, ' . date('d/m/Y') . ')' . $eol . implode($eol, $lines) . $eol);
        return ['added' => count($lines)];

    default:
        throw new Exception("Ação desconhecida: $action");
}
