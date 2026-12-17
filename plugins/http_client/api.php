<?php
// Cliente HTTP: sends a request from the server (curl) and reads the environment files.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

$max_body = 5 * 1024 * 1024;

switch ($action) {
    case 'envs':
        // http-client.env.json and http-client.private.env.json next to the .http file (JetBrains format):
        // { "local": { "baseUrl": "..." }, "producao": { ... } }. The private file wins.
        $rel = str_replace('\\', '/', (string)($_POST['path'] ?? ''));
        $dir = dirname(get_absolute_path($rel));
        $envs = [];
        $files = [];
        foreach (['http-client.env.json', 'http-client.private.env.json'] as $name) {
            $file = $dir . '/' . $name;
            if (!is_file($file)) continue;
            $data = json_decode((string)file_get_contents($file), true);
            if (!is_array($data)) throw new Exception("O $name não é um JSON válido.");
            $files[] = $name;
            foreach ($data as $env => $vars) {
                if (!is_array($vars)) continue;
                foreach ($vars as $k => $v) $envs[$env][$k] = is_scalar($v) ? (string)$v : json_encode($v);
            }
        }
        // {{$dotenv NAME}}: the nearest .env, in the file's folder or up to 3 folders above.
        $dotenv = [];
        $root = rtrim(str_replace('\\', '/', WORKSPACE_ROOT), '/');
        $d = $dir;
        for ($i = 0; $i < 4 && $d && strpos(str_replace('\\', '/', $d), $root) === 0; $i++) {
            if (is_file($d . '/.env')) {
                foreach (preg_split('/\r\n|\n|\r/', (string)file_get_contents($d . '/.env')) as $line) {
                    if (!preg_match('/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/', $line, $m)) continue;
                    $v = trim($m[2]);
                    if ($v !== '' && ($v[0] === '"' || $v[0] === "'")) {
                        $end = strpos($v, $v[0], 1);
                        $v = $end === false ? substr($v, 1) : substr($v, 1, $end - 1);
                    } else {
                        $v = preg_replace('/\s+#.*$/', '', $v);
                    }
                    $dotenv[$m[1]] = $v;
                }
                break;
            }
            $parent = dirname($d);
            if ($parent === $d) break;
            $d = $parent;
        }
        return ['envs' => (object)$envs, 'files' => $files, 'dotenv' => (object)$dotenv];

    case 'send':
        if (!function_exists('curl_init')) throw new Exception('A extensão curl do PHP não está ativa.');
        $method = strtoupper(trim((string)($_POST['method'] ?? 'GET')));
        if (!preg_match('/^[A-Z]{3,10}$/', $method)) throw new Exception('Método inválido.');
        $url = trim((string)($_POST['url'] ?? ''));
        if (!preg_match('~^https?://~i', $url)) throw new Exception('A URL precisa começar com http:// ou https://.');
        $headers = json_decode((string)($_POST['headers'] ?? '[]'), true) ?: [];
        $body = (string)($_POST['body'] ?? '');
        $timeout = max(1, min(300, (int)($plugin_settings['timeout'] ?? 30)));
        $verify = !isset($plugin_settings['verify_ssl']) || $plugin_settings['verify_ssl'];
        $follow = !empty($plugin_settings['follow']);

        $sendHeaders = [];
        foreach ($headers as $h) {
            if (!is_array($h) || count($h) < 2) continue;
            $name = trim((string)$h[0]);
            if ($name === '' || preg_match('/[\r\n:]/', $name)) continue;
            $sendHeaders[] = $name . ': ' . str_replace(["\r", "\n"], ' ', (string)$h[1]);
        }
        if (!preg_grep('/^user-agent:/i', $sendHeaders)) $sendHeaders[] = 'User-Agent: KodeWeb-HTTP';
        $sendHeaders[] = 'Expect:'; // no 100-continue round trip

        $respHeaders = [];
        $size = 0;
        $truncated = false;
        $buffer = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $sendHeaders,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => min(15, $timeout),
            CURLOPT_FOLLOWLOCATION => $follow,
            CURLOPT_MAXREDIRS => 10,
            CURLOPT_SSL_VERIFYPEER => $verify,
            CURLOPT_SSL_VERIFYHOST => $verify ? 2 : 0,
            CURLOPT_ENCODING => '', // accept and decode gzip/br
            CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$respHeaders) {
                $t = trim($line);
                if (preg_match('~^HTTP/~', $t)) $respHeaders = []; // a redirect starts a new set
                elseif ($t !== '' && strpos($t, ':') !== false) {
                    [$k, $v] = explode(':', $t, 2);
                    $respHeaders[] = [trim($k), trim($v)];
                }
                return strlen($line);
            },
            CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$buffer, &$size, &$truncated, $max_body) {
                $size += strlen($chunk);
                if (strlen($buffer) < $max_body) $buffer .= substr($chunk, 0, $max_body - strlen($buffer));
                else $truncated = true;
                return strlen($chunk);
            },
        ]);
        if ($method === 'HEAD') curl_setopt($ch, CURLOPT_NOBODY, true);
        if ($body !== '' && !in_array($method, ['GET', 'HEAD'], true)) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        elseif ($body !== '' && $method === 'GET') curl_setopt($ch, CURLOPT_POSTFIELDS, $body); // rare, but allowed

        $ok = curl_exec($ch);
        $info = curl_getinfo($ch);
        $err = curl_error($ch);
        unset($ch); // curl_close() is a no-op since PHP 8 and deprecated in 8.5
        if ($ok === false && $err !== '') throw new Exception('Falhou: ' . $err);

        $ctype = '';
        foreach ($respHeaders as [$k, $v]) if (strcasecmp($k, 'content-type') === 0) $ctype = $v;
        $binary = !mb_check_encoding($buffer, 'UTF-8') || preg_match('~^(image|audio|video)/|application/(pdf|zip|octet-stream)~i', $ctype);
        return [
            'status' => (int)$info['http_code'],
            'time_ms' => (int)round(($info['total_time'] ?? 0) * 1000),
            'size' => $size,
            'url' => $info['url'] ?? $url,
            'ip' => $info['primary_ip'] ?? '',
            'redirects' => (int)($info['redirect_count'] ?? 0),
            'headers' => $respHeaders,
            'content_type' => $ctype,
            'binary' => (bool)$binary,
            'body' => $binary ? base64_encode($buffer) : $buffer,
            'truncated' => $truncated,
        ];

    default:
        throw new Exception("Ação desconhecida: $action");
}
