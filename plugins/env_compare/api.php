<?php
// .env lado a lado: compares any two .env* files in a project, can create new .env* files,
// and can append missing keys from the right file into the left file.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

$example_name = basename((string)($plugin_settings['example'] ?? '.env.example')) ?: '.env.example';

$env_project = function () {
    $rel = trim(str_replace('\\', '/', (string)($_POST['project'] ?? '')), '/');
    $abs = get_absolute_path($rel);
    if (!is_dir($abs)) throw new Exception('Pasta não encontrada.');
    return [$rel, $abs];
};

$env_safe_name = function ($raw, $fallback = null) {
    $name = trim((string)$raw);
    if ($name === '' && $fallback !== null) {
        return $fallback;
    }
    if ($name !== '' && $name[0] !== '.') {
        $name = '.env.' . ltrim($name, '.');
    }
    $name = basename(str_replace('\\', '/', $name));
    if (!preg_match('/^\.env(\.[A-Za-z0-9._-]+)?$/', $name) || strpos($name, '..') !== false) {
        throw new Exception('Nome de arquivo .env inválido. Use algo como .env, .env.example ou .env.production.');
    }
    return $name;
};

$env_list_files = function ($dir) use ($example_name) {
    $files = [];
    foreach (glob($dir . '/.env*') ?: [] as $path) {
        if (!is_file($path)) continue;
        $name = basename($path);
        if (!preg_match('/^\.env(\..+)?$/', $name)) continue;
        $files[] = $name;
    }
    usort($files, function ($a, $b) use ($example_name) {
        $rank = function ($n) use ($example_name) {
            if ($n === '.env') return 0;
            if ($n === $example_name) return 1;
            return 2;
        };
        $ra = $rank($a);
        $rb = $rank($b);
        return $ra !== $rb ? $ra - $rb : strcasecmp($a, $b);
    });
    return $files;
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
        $check = function ($dir, $rel) use (&$found, $env_list_files) {
            if (count($env_list_files($dir)) > 0) $found[] = $rel;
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
        $files = $env_list_files($abs);
        $left_name = $env_safe_name($_POST['left'] ?? '', '.env');
        $right_raw = trim((string)($_POST['right'] ?? ''));
        if ($right_raw !== '') {
            $right_name = $env_safe_name($right_raw);
        } elseif (in_array($example_name, $files, true) && $example_name !== $left_name) {
            $right_name = $example_name;
        } else {
            $other = array_values(array_filter($files, fn ($f) => $f !== $left_name));
            $right_name = $other[0] ?? $example_name;
        }

        $env = $env_parse($abs . '/' . $left_name);
        $example = $env_parse($abs . '/' . $right_name);
        if ($env === null && $example === null) throw new Exception("Não há $left_name nem $right_name nesta pasta.");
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
            'files' => $files,
            'left' => $left_name,
            'right' => $right_name,
            'has_env' => $env !== null,
            'has_example' => $example !== null,
            'env_path' => $base . $left_name,
            'example_path' => $base . $right_name,
            'example' => $right_name,
        ];

    case 'add_missing':
        // Appends the right file's lines for keys the left file lacks (creates left from right if absent).
        [$rel, $abs] = $env_project();
        $left_name = $env_safe_name($_POST['left'] ?? '', '.env');
        $right_name = $env_safe_name($_POST['right'] ?? '', $example_name);
        $example = $env_parse($abs . '/' . $right_name);
        if ($example === null) throw new Exception("Não há $right_name nesta pasta.");
        $envFile = $abs . '/' . $left_name;
        if (!is_file($envFile)) {
            if (!copy($abs . '/' . $right_name, $envFile)) throw new Exception("Não foi possível criar o $left_name.");
            return ['created' => true, 'added' => count($example), 'left' => $left_name, 'right' => $right_name];
        }
        $env = $env_parse($envFile) ?? [];
        $want = json_decode((string)($_POST['keys'] ?? '[]'), true) ?: [];
        $lines = [];
        foreach ($want as $k) {
            if (isset($example[$k]) && !isset($env[$k])) $lines[] = $example[$k][2];
        }
        if (!$lines) return ['added' => 0, 'left' => $left_name, 'right' => $right_name];
        $current = (string)file_get_contents($envFile);
        $eol = strpos($current, "\r\n") !== false ? "\r\n" : "\n";
        $prefix = ($current === '' || substr($current, -1) === "\n") ? '' : $eol;
        file_put_contents($envFile, $current . $prefix . $eol . '# Vindas do ' . $right_name . ' (KodeWeb, ' . date('d/m/Y') . ')' . $eol . implode($eol, $lines) . $eol);
        return ['added' => count($lines), 'left' => $left_name, 'right' => $right_name];

    case 'create_env':
        [$rel, $abs] = $env_project();
        $name = $env_safe_name($_POST['name'] ?? '');
        $target = $abs . '/' . $name;
        if (is_file($target)) {
            throw new Exception("Já existe um arquivo $name nesta pasta.");
        }
        $copyFromRaw = trim((string)($_POST['copy_from'] ?? ''));
        if ($copyFromRaw !== '') {
            $copyName = $env_safe_name($copyFromRaw);
            $source = $abs . '/' . $copyName;
            if (!is_file($source)) {
                throw new Exception("Arquivo de origem $copyName não encontrado.");
            }
            if (!copy($source, $target)) {
                throw new Exception("Não foi possível criar $name a partir de $copyName.");
            }
        } else {
            if (file_put_contents($target, '') === false) {
                throw new Exception("Não foi possível criar $name.");
            }
        }
        $base = $rel === '' ? '' : $rel . '/';
        return [
            'name' => $name,
            'path' => $base . $name,
            'files' => $env_list_files($abs),
        ];

    default:
        throw new Exception("Ação desconhecida: $action");
}
