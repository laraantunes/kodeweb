<?php
// plugins/interactive_terminal/api.php - Authenticated plugin API (called via api/plugin.php)
if (!defined('KODEWEB_PLUGIN_API')) exit;

/**
 * Splits a shell-style arguments string into an array of arguments (respects single/double quotes).
 */
$splitArgs = static function (string $str): array {
    $str = trim($str);
    if ($str === '') return [];
    preg_match_all('/"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"|\'([^\']*)\'|(\S+)/', $str, $matches, PREG_SET_ORDER);
    $args = [];
    foreach ($matches as $m) {
        if ($m[1] !== '') {
            $args[] = stripcslashes($m[1]);
        } elseif ($m[2] !== '') {
            $args[] = $m[2];
        } elseif (isset($m[3]) && $m[3] !== '') {
            $args[] = $m[3];
        }
    }
    return $args;
};

$createTicket = static function (array $payload): string {
    $dir = kw_data_dir() . '/ws_tickets';
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    foreach (glob($dir . '/*') ?: [] as $old) {
        if (@filemtime($old) < time() - 120) @unlink($old);
    }
    $ticket = bin2hex(random_bytes(32));
    $payload['created'] = time();
    file_put_contents($dir . '/' . hash('sha256', $ticket), json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    return $ticket;
};

if ($action === 'start') {
    $preset = (string)($_POST['preset'] ?? 'shell');
    if (!in_array($preset, ['shell', 'agy', 'claude'], true)) {
        throw new Exception('Preset de terminal inválido.');
    }

    $connectionId = trim((string)($_POST['connection_id'] ?? ''));
    if ($connectionId !== '' && !preg_match('/^[A-Za-z0-9_]{1,64}$/', $connectionId)) {
        throw new Exception('Conexão SSH inválida.');
    }
    if ($connectionId !== '' && $preset !== 'shell') {
        throw new Exception('Antigravity e Claude Code só podem ser abertos em sessões locais.');
    }

    // Resolve cwd safely inside WORKSPACE_ROOT
    $relPath = trim((string)($_POST['path'] ?? ''));
    $cwd = WORKSPACE_ROOT;
    if ($relPath !== '') {
        try {
            $abs = get_absolute_path($relPath);
            if (is_file($abs)) {
                $abs = dirname($abs);
            }
            if (is_dir($abs)) {
                $cwd = $abs;
            }
        } catch (Throwable $e) {
            $cwd = WORKSPACE_ROOT;
        }
    }

    // Resolve command and args from plugin settings
    $command = '';
    $args = [];
    if ($preset === 'agy') {
        $command = trim((string)($plugin_settings['agy_bin'] ?? 'agy'));
        if ($command === '') $command = 'agy';
        $args = $splitArgs((string)($plugin_settings['agy_args'] ?? ''));
    } elseif ($preset === 'claude') {
        $command = trim((string)($plugin_settings['claude_bin'] ?? 'claude'));
        if ($command === '') $command = 'claude';
        $args = $splitArgs((string)($plugin_settings['claude_args'] ?? ''));
    }

    $isWin = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
    $pluginDir = __DIR__;
    $goExe = $pluginDir . DIRECTORY_SEPARATOR . 'pty-server.exe';
    $hasGoExe = $isWin && is_file($goExe);

    if ($isWin && !$hasGoExe && $preset !== 'shell') {
        throw new Exception('O executável pty-server.exe (ConPTY) não foi encontrado em plugins/interactive_terminal/. No Windows, Antigravity e Claude Code precisam do servidor PTY real.');
    }

    require_once __DIR__ . '/lib.php';
    $port = kw_iterm_ensure_server($hasGoExe);

    $ticket = $createTicket([
        'preset' => $preset,
        'cwd' => $cwd,
        'command' => $command,
        'args' => $args,
        'connection_id' => $connectionId,
    ]);

    return [
        'ticket' => $ticket,
        'preset' => $preset,
        'cwd' => $cwd,
        'port' => $port,
        'has_pty' => !$isWin || $hasGoExe,
    ];
}

throw new Exception('Ação desconhecida.');
