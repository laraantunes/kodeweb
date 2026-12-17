<?php
// Formatar documento: project config for Prettier, and PHP formatting with the project's Pint / php-cs-fixer.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

/** Folders from the file's folder up to the workspace root. */
$formatter_dirs = function ($relPath) {
    $abs = get_absolute_path($relPath);
    $root = rtrim(WORKSPACE_ROOT, '/\\');
    $dir = dirname($abs);
    $dirs = [];
    for ($i = 0; $i < 40 && strlen($dir) >= strlen($root); $i++) {
        $dirs[] = $dir;
        if ($dir === $root) break;
        $parent = dirname($dir);
        if ($parent === $dir) break;
        $dir = $parent;
    }
    return $dirs;
};

switch ($action) {
    case 'prettier_config':
        foreach ($formatter_dirs((string)($_POST['path'] ?? '')) as $dir) {
            foreach (['.prettierrc', '.prettierrc.json', '.prettierrc.yaml', '.prettierrc.yml'] as $name) {
                $file = $dir . DIRECTORY_SEPARATOR . $name;
                if (!is_file($file) || filesize($file) > 65536) continue;
                $text = (string)file_get_contents($file);
                $config = json_decode($text, true);
                if (!is_array($config)) {
                    try {
                        $config = \Symfony\Component\Yaml\Yaml::parse($text);
                    } catch (Exception $e) {
                        $config = null;
                    }
                }
                if (is_array($config)) {
                    unset($config['plugins'], $config['overrides']);
                    return ['config' => (object)$config, 'file' => str_replace('\\', '/', get_relative_path($file))];
                }
            }
            if (is_file($dir . '/package.json')) {
                $pkg = json_decode((string)file_get_contents($dir . '/package.json'), true);
                if (is_array($pkg['prettier'] ?? null)) {
                    return ['config' => (object)$pkg['prettier'], 'file' => str_replace('\\', '/', get_relative_path($dir . '/package.json'))];
                }
            }
        }
        return ['config' => null];

    case 'php':
        if (!kw_can_exec()) throw new Exception('A hospedagem não permite rodar comandos (exec).');
        $content = (string)($_POST['content'] ?? '');
        if (strlen($content) > 2 * 1024 * 1024) throw new Exception('Arquivo grande demais para formatar.');
        $tool = null;
        foreach ($formatter_dirs((string)($_POST['path'] ?? '')) as $dir) {
            if (is_file($dir . '/vendor/bin/pint')) { $tool = ['pint', $dir]; break; }
            if (is_file($dir . '/vendor/bin/php-cs-fixer')) { $tool = ['php-cs-fixer', $dir]; break; }
        }
        if (!$tool) throw new Exception('Nenhum formatador de PHP no projeto. Instale o Pint (composer require laravel/pint --dev) ou o php-cs-fixer.');
        [$name, $dir] = $tool;

        $tmpDir = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'kwfmt_' . bin2hex(random_bytes(6));
        mkdir($tmpDir, 0700);
        $file = $tmpDir . DIRECTORY_SEPARATOR . basename((string)($_POST['name'] ?? 'arquivo.php'));
        if (!preg_match('/\.php$/i', $file)) $file .= '.php';
        file_put_contents($file, $content);

        $win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
        $bin = 'vendor' . DIRECTORY_SEPARATOR . 'bin' . DIRECTORY_SEPARATOR . $name;
        $args = $name === 'pint' ? [$file] : ['fix', $file, '--using-cache=no'];
        if ($name === 'php-cs-fixer') {
            foreach (['.php-cs-fixer.php', '.php-cs-fixer.dist.php'] as $cfg) {
                if (is_file($dir . '/' . $cfg)) { $args[] = '--config=' . $dir . DIRECTORY_SEPARATOR . $cfg; break; }
            }
        }
        $cmd = ($win ? 'cd /d ' : 'cd ') . escapeshellarg($dir) . ' && ' . escapeshellarg(kw_php_cli()) . ' ' . escapeshellarg($bin) . ' ' . implode(' ', array_map('escapeshellarg', $args));
        $out = run_with_timeout($cmd, 60, $timedOut);
        $formatted = (string)@file_get_contents($file);
        @unlink($file);
        @rmdir($tmpDir);
        if ($timedOut) throw new Exception("$name demorou demais.");
        if ($formatted === '' && $content !== '') throw new Exception("$name falhou: " . mb_substr(trim($out), 0, 300));
        if (preg_match('/(Parse error|syntax error|ParseError)/i', $out)) {
            throw new Exception("$name não formatou: o arquivo tem erro de sintaxe.");
        }
        return ['content' => $formatted, 'tool' => $name, 'project' => str_replace('\\', '/', get_relative_path($dir))];

    default:
        throw new Exception("Ação desconhecida: $action");
}
