<?php
// Lizta: keeps the personal access token (encrypted, like the connections) and forwards
// the calls to the Lizta API (/api/v1), so the token never reaches the browser.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

$auth_file = $plugin_data_dir . '/auth.enc';

$read_auth = function () use ($auth_file) {
    if (!is_file($auth_file)) return null;
    $json = KodeWebEncryption::decrypt((string)file_get_contents($auth_file));
    $data = $json ? json_decode($json, true) : null;
    return is_array($data) && !empty($data['url']) && !empty($data['token']) ? $data : null;
};

$normalize_url = function ($url) {
    $url = rtrim(trim((string)$url), '/');
    $url = preg_replace('~/api(/v1)?$~', '', $url);
    if (!preg_match('~^https?://[^\s/]+(/[^\s]*)?$~i', $url)) {
        throw new Exception('Endereço do Lizta inválido. Exemplo: https://lizta.laralabs.dev');
    }
    return $url;
};

// One call to the Lizta API. Returns [status, decoded JSON].
$call = function ($url, $token, $method, $path, $body = null) {
    if (!function_exists('curl_init')) throw new Exception('A extensão curl do PHP não está ativa.');
    $ch = curl_init($url . '/api/v1/' . $path);
    $headers = [
        'Accept: application/json',
        'Authorization: Bearer ' . $token,
        // Some servers drop the Authorization header before PHP: Lizta also reads this one.
        'X-Lizta-Token: ' . $token,
        'User-Agent: KodeWeb-Lizta',
        'Expect:',
    ];
    $opts = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_FOLLOWLOCATION => false,
    ];
    // Local addresses (*.local, *.test, localhost) often use a self-made CA: no certificate check there.
    if (preg_match('~^https://[^/]*(\.local|\.test|\.localhost|localhost)(:\d+)?(/|$)~i', $url)) {
        $opts[CURLOPT_SSL_VERIFYPEER] = false;
        $opts[CURLOPT_SSL_VERIFYHOST] = 0;
    }
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
        $opts[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
    $opts[CURLOPT_HTTPHEADER] = $headers;
    curl_setopt_array($ch, $opts);
    $raw = curl_exec($ch);
    if ($raw === false) {
        $err = curl_error($ch);
        unset($ch);
        throw new Exception('Não foi possível falar com o Lizta: ' . $err);
    }
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    unset($ch);
    $json = json_decode((string)$raw, true);
    return [$status, is_array($json) ? $json : null];
};

$fail = function ($status, $json) {
    if ($status === 401) throw new Exception('O Lizta recusou o token (revogado ou inválido). Crie outro em Lizta › menu do perfil › Preferências › Tokens de acesso.');
    if ($status === 422 && !empty($json['errors'])) {
        $first = reset($json['errors']);
        throw new Exception(is_array($first) ? (string)reset($first) : (string)$first);
    }
    $msg = is_array($json) && !empty($json['message']) ? $json['message'] : 'Resposta inesperada do Lizta (HTTP ' . $status . ').';
    throw new Exception($msg);
};

switch ($action) {
    case 'status':
        $auth = $read_auth();
        return [
            'configured' => (bool)$auth,
            'url' => $auth['url'] ?? '',
            'hint' => $auth ? substr($auth['token'], -4) : '',
            'user' => $auth['user'] ?? null,
        ];

    case 'save':
        // A new token, or only a new address (keeps the saved token).
        $old = $read_auth();
        $url = $normalize_url($_POST['url'] ?? '');
        $token = trim((string)($_POST['token'] ?? ''));
        if ($token === '') $token = $old['token'] ?? '';
        if ($token === '') throw new Exception('Cole o token criado no Lizta.');
        if (!preg_match('/^lzt_[A-Za-z0-9]{20,96}$/', $token)) throw new Exception('Isso não parece um token do Lizta (começa com lzt_).');
        [$status, $json] = $call($url, $token, 'GET', 'me');
        if ($status !== 200 || empty($json['user'])) $fail($status, $json);
        $data = ['url' => $url, 'token' => $token, 'user' => $json['user']];
        $enc = KodeWebEncryption::encrypt(json_encode($data));
        if (file_put_contents($auth_file, $enc) === false) throw new Exception('Não foi possível salvar o token.');
        return ['url' => $url, 'hint' => substr($token, -4), 'user' => $json['user']];

    case 'forget':
        if (is_file($auth_file)) @unlink($auth_file);
        return ['forgotten' => true];

    case 'call':
        $auth = $read_auth();
        if (!$auth) throw new Exception('Conecte o Lizta em Opções › Plugins › Lizta › Configurar.');
        $method = strtoupper((string)($_POST['method'] ?? 'GET'));
        $path = ltrim((string)($_POST['path'] ?? ''), '/');
        // Only the routes the plugin uses.
        $allowed = [
            'GET' => '~^(me|lists|lists/[A-Za-z0-9-]{8,64}/tasks|tasks/\d+)$~',
            'POST' => '~^(lists/[A-Za-z0-9-]{8,64}/tasks|tasks/\d+/toggle|tasks/\d+/comments)$~',
        ];
        if (!isset($allowed[$method]) || !preg_match($allowed[$method], $path)) throw new Exception('Chamada não permitida.');
        $query = json_decode((string)($_POST['query'] ?? '{}'), true);
        if (is_array($query) && $query) $path .= '?' . http_build_query($query);
        $body = isset($_POST['body']) ? json_decode((string)$_POST['body'], true) : null;
        [$status, $json] = $call($auth['url'], $auth['token'], $method, $path, $method === 'GET' ? null : ($body ?: new stdClass()));
        if ($status < 200 || $status >= 300) $fail($status, $json);
        return ['data' => $json];

    case 'abs_path':
        // Absolute path of a workspace file, for the "#open=" link back to the IDE.
        $rel = str_replace('\\', '/', (string)($_POST['path'] ?? ''));
        if ($rel === '' || strpos($rel, '://') !== false) throw new Exception('Arquivo inválido.');
        $abs = get_absolute_path($rel);
        if (!$abs || !file_exists($abs)) throw new Exception('Arquivo não encontrado no workspace.');
        return ['abs' => str_replace('\\', '/', realpath($abs) ?: $abs)];

    default:
        throw new Exception('Ação desconhecida.');
}
