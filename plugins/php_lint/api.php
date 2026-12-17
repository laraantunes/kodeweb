<?php
// Erros ao salvar: checks PHP syntax with the server's php -l, on the text being saved.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

switch ($action) {
    case 'lint':
        if (!kw_can_exec()) throw new Exception('A hospedagem não permite rodar comandos (exec).');
        $content = (string)($_POST['content'] ?? '');
        $name = basename((string)($_POST['name'] ?? 'arquivo.php'));
        if (strlen($content) > 5 * 1024 * 1024) throw new Exception('Arquivo grande demais para verificar.');

        // The text in the editor (maybe not saved yet), in a temp file.
        $tmp = tempnam(sys_get_temp_dir(), 'kwlint');
        $file = $tmp . '.php';
        rename($tmp, $file);
        file_put_contents($file, $content);
        $cmd = escapeshellarg(kw_php_cli()) . ' -d display_errors=1 -d error_reporting=-1 -d log_errors=0 -l ' . escapeshellarg($file);
        $out = run_with_timeout($cmd, 20, $timedOut);
        @unlink($file);
        if ($timedOut) throw new Exception('php -l demorou demais.');

        $out = str_replace([$file, basename($file)], [$name, $name], $out);
        if (preg_match('/No syntax errors detected/i', $out)) {
            return ['ok' => true, 'php' => PHP_VERSION];
        }
        if (preg_match('/(?:PHP )?((?:Parse|Fatal) error):\s*(.+?) in .+? on line (\d+)/i', $out, $m)) {
            return ['ok' => false, 'message' => trim($m[2]), 'kind' => $m[1], 'line' => (int)$m[3]];
        }
        // php not found or another problem: report it without blocking the save.
        throw new Exception(trim($out) !== '' ? 'php -l: ' . mb_substr(trim($out), 0, 300) : 'Não foi possível rodar o php na linha de comando.');

    default:
        throw new Exception("Ação desconhecida: $action");
}
