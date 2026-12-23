<?php
// api/base.php - Common base for KodeWeb IDE APIs
header('Content-Type: application/json; charset=utf-8');

define('IS_API', true);
$rootDir = dirname(__DIR__);
require_once $rootDir . '/auth.php';
require_once $rootDir . '/config.php';
require_once $rootDir . '/encryption.php';
require_once $rootDir . '/vendor/autoload.php';

// Define the root workspace path (parent of kodeweb directory or custom)
$workspace_path = dirname($rootDir);
$env_workspace = getenv('KODEWEB_WORKSPACE_PATH');
if ($env_workspace !== false && trim($env_workspace) !== '') {
    $workspace_path = trim($env_workspace);
}
if (isset($env['WORKSPACE_PATH']) && trim($env['WORKSPACE_PATH']) !== '') {
    $workspace_path = trim($env['WORKSPACE_PATH']);
}
define('WORKSPACE_ROOT', realpath($workspace_path) ?: $workspace_path);

class KodeWebPathException extends Exception {}

/**
 * Uses "/" in a local path. Only on Windows: on Linux "\" is a valid character in a name,
 * and turning a folder called "\" into "/" made "site/\" mean "site" (deleting one deleted the other).
 */
function kw_slashes($path) {
    return DIRECTORY_SEPARATOR === '\\' ? str_replace('\\', '/', (string)$path) : (string)$path;
}

/**
 * Resolves a path relative to the workspace. Any ".." segment is refused, so the
 * result can never leave WORKSPACE_ROOT (no str_replace tricks like "....//").
 */
function get_absolute_path($relativePath) {
    $relativePath = (string)$relativePath;
    if (strpos($relativePath, "\0") !== false) {
        throw new KodeWebPathException("Caminho inválido.");
    }
    // ".." between backslashes is refused on every system, even where "\" is not a separator
    if (preg_match('#(^|[\\\\/])\.\.([\\\\/]|$)#', $relativePath)) {
        throw new KodeWebPathException("Caminho fora do workspace não é permitido.");
    }
    $segments = [];
    foreach (preg_split('#/+#', kw_slashes($relativePath)) as $seg) {
        if ($seg === '' || $seg === '.') continue;
        // "..", and on Windows also ".. " or "...." (trailing dots/spaces are dropped by the OS)
        if ($seg === '..' || preg_match('/^[.\s]+$/', $seg)) {
            throw new KodeWebPathException("Caminho fora do workspace não é permitido.");
        }
        $segments[] = $seg;
    }
    if (!$segments) {
        return WORKSPACE_ROOT;
    }
    return rtrim(WORKSPACE_ROOT, '/\\') . DIRECTORY_SEPARATOR . implode(DIRECTORY_SEPARATOR, $segments);
}

/** Same as get_absolute_path(), but refuses the workspace root itself (delete, rename...). */
function get_item_path($relativePath) {
    $abs = get_absolute_path($relativePath);
    if ($abs === WORKSPACE_ROOT) {
        throw new KodeWebPathException("Operação não permitida na raiz do workspace.");
    }
    return $abs;
}

/** A single file or folder name: no separators, not "." or "..". */
function valid_item_name($name) {
    $name = trim((string)$name);
    if ($name === '' || preg_match('/^[.\s]+$/', $name) || preg_match('#[\\\\/\0]#', $name)) {
        throw new KodeWebPathException("Nome inválido: use só o nome, sem barras.");
    }
    return $name;
}

/** Relative path (as shown in the UI) of an absolute path inside the workspace. */
function get_relative_path($absPath) {
    $root = rtrim(WORKSPACE_ROOT, '/\\');
    if (strpos($absPath, $root) !== 0) return '';
    // Always "/" (Windows gives "\\"): the IDE keys its tabs by this path, and the search
    // answers with "/", so mixed separators opened the same file twice.
    return ltrim(kw_slashes(substr($absPath, strlen($root))), '/');
}

/** Path of a saved connection file. The id is checked so it cannot point elsewhere. */
function connection_file($connection_id) {
    if (!is_string($connection_id) || !preg_match('/^[A-Za-z0-9_]{1,64}$/', $connection_id)) {
        throw new Exception("Conexão inválida.");
    }
    return kw_connections_dir() . '/' . $connection_id . '.enc';
}

/** Error log lives in data/ (blocked from the web), never in the app root. */
function kodeweb_log_error($action, $message) {
    @file_put_contents(kw_data_dir() . '/kodeweb_error.log', date('Y-m-d H:i:s') . " - Action [{$action}]: " . $message . "\n", FILE_APPEND);
}

// Helper to get PDO connection from connection ID
function get_pdo_connection($connection_id, $database_override = null) {
    global $rootDir;
    if (empty($connection_id)) {
        throw new Exception("Conexão não especificada.");
    }
    
    $file = connection_file($connection_id);
    if (!file_exists($file)) {
        throw new Exception("Conexão não encontrada.");
    }
    
    $encryptedData = file_get_contents($file);
    $decryptedData = KodeWebEncryption::decrypt($encryptedData);
    if (!$decryptedData) {
        throw new Exception("Erro de descriptografia dos dados de conexão.");
    }
    
    $connInfo = json_decode($decryptedData, true);
    if (!$connInfo) {
        throw new Exception("Dados de conexão inválidos.");
    }
    
    $driver = $connInfo['driver'];
    $host = $connInfo['host'];
    $port = $connInfo['port'];
    $username = $connInfo['username'];
    $password = $connInfo['password'];
    $database = ($database_override !== null && $database_override !== '') ? $database_override : $connInfo['database'];
    
    $dsn = '';
    if ($driver === 'mysql') {
        if ($database !== null && $database !== '') {
            $dsn = "mysql:host=$host;dbname=$database;charset=utf8mb4";
        } else {
            $dsn = "mysql:host=$host;charset=utf8mb4";
        }
        if (!empty($port)) {
            $dsn .= ";port=$port";
        }
    } elseif ($driver === 'pgsql') {
        if ($database !== null && $database !== '') {
            $dsn = "pgsql:host=$host;dbname=$database";
        } else {
            $dsn = "pgsql:host=$host";
        }
        if (!empty($port)) {
            $dsn .= ";port=$port";
        }
    } elseif ($driver === 'sqlite') {
        $dsn = "sqlite:" . get_absolute_path($database);
    } else {
        throw new Exception("Driver do banco de dados não suportado: $driver");
    }
    
    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 5
    ];
    if ($driver === 'mysql') {
        // rowCount() counts matched rows, so saving a row without changes isn't reported as "nothing changed"
        $options[PDO::MYSQL_ATTR_FOUND_ROWS] = true;
    }
    
    return [
        'pdo' => new PDO($dsn, $username, $password, $options),
        'driver' => $driver,
        'database' => $database
    ];
}

// Helper function to get FTP connection
function get_ftp_connection($connection_id) {
    global $rootDir;
    if (empty($connection_id)) {
        throw new Exception("Conexão FTP não especificada.");
    }
    
    $file = connection_file($connection_id);
    if (!file_exists($file)) {
        throw new Exception("Conexão FTP não encontrada.");
    }
    
    $encryptedData = file_get_contents($file);
    $decryptedData = KodeWebEncryption::decrypt($encryptedData);
    if (!$decryptedData) {
        throw new Exception("Erro de descriptografia dos dados de conexão FTP.");
    }
    
    $connInfo = json_decode($decryptedData, true);
    if (!$connInfo || !isset($connInfo['type']) || $connInfo['type'] !== 'ftp') {
        throw new Exception("Dados de conexão FTP inválidos.");
    }
    return $connInfo;
}

function get_ssh_connection($connection_id) {
    global $rootDir;
    if (empty($connection_id)) throw new Exception("Conexão SSH não especificada.");
    $file = connection_file($connection_id);
    if (!file_exists($file)) throw new Exception("Conexão SSH não encontrada.");
    $encryptedData = file_get_contents($file);
    $decryptedData = KodeWebEncryption::decrypt($encryptedData);
    if (!$decryptedData) throw new Exception("Erro de descriptografia dos dados de conexão SSH.");
    $connInfo = json_decode($decryptedData, true);
    if (!$connInfo || !isset($connInfo['type']) || $connInfo['type'] !== 'ssh') throw new Exception("Dados de conexão SSH inválidos.");
    return $connInfo;
}

function connect_ssh($connInfo) {
    if (!class_exists('\phpseclib3\Net\SSH2')) throw new Exception("A biblioteca phpseclib não está carregada.");
    $host = $connInfo['host'];
    $port = !empty($connInfo['port']) ? (int)$connInfo['port'] : 22;
    $username = $connInfo['username'];
    $password = $connInfo['password'];
    $ssh = new \phpseclib3\Net\SSH2($host, $port);
    if (!$ssh->login($username, $password)) throw new Exception("Falha de autenticação SSH.");
    return $ssh;
}

/** Records a failed FTP connection in data/ftp_error.log and returns PHP's message. */
function kw_ftp_log($label) {
    $error = error_get_last();
    $msg = $error ? $error['message'] : "Desconhecido";
    @file_put_contents(kw_data_dir() . '/ftp_error.log', date('Y-m-d H:i:s') . " - $label: $msg\n", FILE_APPEND);
    return $msg;
}

/**
 * Opens an FTP connection. $connInfo['encryption']:
 *   'tls'   explicit FTPS, never falls back to plain FTP;
 *   'none'  plain FTP;
 *   not set (saved before the option existed): TLS when the server offers it, plain otherwise.
 * PHP's ftp extension doesn't check the server's certificate.
 */
function connect_ftp($connInfo) {
    $host = $connInfo['host'];
    $port = !empty($connInfo['port']) ? (int)$connInfo['port'] : 21;
    $username = $connInfo['username'];
    $password = $connInfo['password'];
    $encryption = $connInfo['encryption'] ?? 'auto';
    
    if (!function_exists('ftp_connect')) {
        throw new Exception("Extensão FTP não está habilitada no PHP.");
    }
    if ($encryption === 'tls' && !function_exists('ftp_ssl_connect')) {
        throw new Exception("O PHP deste servidor não tem suporte a FTP com TLS (extensão openssl).");
    }
    
    $connectError = "Não foi possível conectar ao servidor FTP $host:$port.";
    $loginError = "Falha na autenticação FTP para o usuário $username.";
    
    if ($encryption !== 'none' && function_exists('ftp_ssl_connect')) {
        $ftp = @ftp_ssl_connect($host, $port, 10);
        if (!$ftp) {
            kw_ftp_log("Connect Error ($host:$port)");
            throw new Exception($connectError);
        }
        error_clear_last();
        if (@ftp_login($ftp, $username, $password)) {
            // Without PROT P the login is encrypted but the files are not.
            if ($encryption === 'tls' && !preg_match('/^2/', (string)(@ftp_raw($ftp, 'PROT P')[0] ?? ''))) {
                @ftp_close($ftp);
                throw new Exception("O servidor FTP $host não aceita criptografar a transferência dos arquivos.");
            }
            ftp_pasv($ftp, true);
            return $ftp;
        }
        kw_ftp_log("TLS Login Error ($username@$host)");
        @ftp_close($ftp);
        
        // TLS is negotiated inside ftp_login(), so ask the server whether the TLS or the login failed.
        $ftp = @ftp_connect($host, $port, 10);
        if (!$ftp) {
            kw_ftp_log("Connect Error ($host:$port)");
            throw new Exception($connectError);
        }
        $reply = (string)(@ftp_raw($ftp, 'AUTH TLS')[0] ?? '');
        if (!preg_match('/^5/', $reply)) {
            @ftp_close($ftp);
            throw new Exception(strpos($reply, '234') === 0
                ? "$loginError Confira o usuário e a senha; se estiverem certos, a negociação TLS com o servidor falhou."
                : $connectError);
        }
        if ($encryption === 'tls') {
            @ftp_close($ftp);
            throw new Exception("O servidor FTP $host:$port não oferece criptografia (TLS).");
        }
        // Old connection to a server without TLS: go on with this plain connection.
    } else {
        $ftp = @ftp_connect($host, $port, 10);
        if (!$ftp) {
            kw_ftp_log("Connect Error ($host:$port)");
            throw new Exception($connectError);
        }
    }
    
    if (!@ftp_login($ftp, $username, $password)) {
        $msg = kw_ftp_log("Login Error ($username@$host)");
        @ftp_close($ftp);
        if ($encryption === 'none' && preg_match('/\b(TLS|SSL|encrypt\w*|cleartext)\b/i', $msg)) {
            throw new Exception("O servidor FTP $host exige criptografia. Edite a conexão e escolha FTP com TLS (FTPS).");
        }
        throw new Exception($loginError);
    }
    
    ftp_pasv($ftp, true);
    return $ftp;
}

/**
 * Runs a shell command with stdout+stderr together and a time limit, so a command that
 * waits for input (or never ends) can't hang the request forever.
 */
function run_with_timeout($cmd, $timeout, &$timedOut) {
    $timedOut = false;
    // Output goes to a temp file: on Windows, reading a process pipe blocks and the
    // time limit would never be checked.
    $outFile = tempnam(sys_get_temp_dir(), 'kwterm');
    $null = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN' ? 'NUL' : '/dev/null';
    $proc = @proc_open($cmd, [0 => ['file', $null, 'r'], 1 => ['file', $outFile, 'w'], 2 => ['redirect', 1]], $pipes);
    if (!is_resource($proc)) {
        @unlink($outFile);
        return @shell_exec($cmd) ?? '';
    }
    $start = microtime(true);
    while (true) {
        $status = proc_get_status($proc);
        if (!$status['running']) break;
        if (microtime(true) - $start > $timeout) {
            $timedOut = true;
            if ($null === 'NUL') {
                @exec('taskkill /F /T /PID ' . (int)$status['pid'] . ' 2>NUL');
            } else {
                @proc_terminate($proc, 9);
            }
            break;
        }
        usleep(50000);
    }
    @proc_close($proc);
    $out = (string)@file_get_contents($outFile);
    @unlink($outFile);
    return $out;
}

/** Settings saved by Opções (data/user-settings.yaml). */
function kw_user_settings() {
    $file = kw_data_dir() . '/user-settings.yaml';
    if (!file_exists($file)) return [];
    try {
        return \Symfony\Component\Yaml\Yaml::parseFile($file) ?: [];
    } catch (Exception $e) {
        return [];
    }
}

function kw_save_user_settings(array $settings) {
    file_put_contents(kw_data_dir() . '/user-settings.yaml', \Symfony\Component\Yaml\Yaml::dump($settings, 6, 2));
}

/** True when the hosting allows running commands (exec/proc_open not disabled). */
function kw_can_exec() {
    $disabled = array_map('trim', explode(',', (string)ini_get('disable_functions')));
    return function_exists('proc_open') && !in_array('proc_open', $disabled, true)
        && function_exists('exec') && !in_array('exec', $disabled, true);
}

/**
 * Path of the PHP command-line binary. Under Apache PHP_BINARY is httpd itself, so look
 * next to the loaded php.ini (XAMPP: php/php.exe), then PHP_BINDIR, then the PATH.
 */
function kw_php_cli() {
    static $found = null;
    if ($found !== null) return $found;
    $win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
    $exe = $win ? 'php.exe' : 'php';
    $candidates = [];
    $env = getenv('KODEWEB_PHP_CLI');
    if ($env) $candidates[] = $env;
    if (defined('PHP_BINARY') && PHP_BINARY !== '' && preg_match('/^php[\d.]*(\.exe)?$/i', basename(PHP_BINARY))) {
        $candidates[] = PHP_BINARY;
    }
    if (defined('PHP_BINARY') && stripos(basename((string)PHP_BINARY), 'frankenphp') === 0) {
        $candidates[] = dirname(PHP_BINARY) . DIRECTORY_SEPARATOR . $exe;
    }
    $ini = php_ini_loaded_file();
    if ($ini) $candidates[] = dirname($ini) . DIRECTORY_SEPARATOR . $exe;
    $candidates[] = PHP_BINDIR . DIRECTORY_SEPARATOR . $exe;
    foreach ($candidates as $c) {
        if (is_file($c)) return $found = $c;
    }
    return $found = 'php';
}

/** Whether a program is on the server's PATH (composer, node, git...). */
function kw_has_program($name) {
    if (!kw_can_exec() || !preg_match('/^[a-z0-9_\-]+$/i', $name)) return false;
    $win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
    $out = [];
    $code = 1;
    @exec(($win ? 'where ' : 'command -v ') . $name . ($win ? ' 2>NUL' : ' 2>/dev/null'), $out, $code);
    return $code === 0 && !empty($out);
}

/** Private folder of a plugin inside data/ (blocked from the web). */
function kw_plugin_data_dir($plugin) {
    $dir = kw_data_dir() . '/plugins/' . preg_replace('/[^a-z0-9_\-]/i', '', $plugin);
    if (!is_dir($dir)) @mkdir($dir, 0700, true);
    return $dir;
}

$action = $_GET['action'] ?? $_POST['action'] ?? '';

// Only these actions may run on GET (they only read). Everything else must be a POST
// carrying the session's CSRF token, so a link or another site can't trigger it.
$kodeweb_read_actions = [
    'files_list', 'files_list_recursive', 'file_read', 'file_serve',
    'db_connections_list', 'db_list_databases', 'db_list_tables', 'db_table_structure',
    'ftp_connections_list', 'ssh_connections_list', 'git_repos', 'status', 'get_plugins',
];
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    if (!in_array($action, $kodeweb_read_actions, true)) {
        http_response_code(405);
        echo json_encode(['success' => false, 'message' => 'Esta ação precisa ser enviada por POST.']);
        exit;
    }
} elseif (!kodeweb_csrf_valid()) {
    http_response_code(403);
    echo json_encode(['success' => false, 'message' => 'Sessão expirada ou requisição inválida. Recarregue a página.']);
    exit;
}

/**
 * Settings from .editorconfig files that apply to a workspace file: walks from the
 * file's folder up to the workspace root (or a file with root = true). Only the keys
 * the editor uses are returned.
 */
function kodeweb_editorconfig($absFile) {
    $root = rtrim(str_replace('\\', '/', WORKSPACE_ROOT), '/');
    $file = str_replace('\\', '/', $absFile);
    $dir = dirname($file);
    $layers = [];
    for ($i = 0; $i < 30; $i++) {
        $cfg = $dir . '/.editorconfig';
        if (is_file($cfg) && filesize($cfg) < 65536) {
            $layers[] = [$dir, file_get_contents($cfg)];
            if (preg_match('/^\s*root\s*=\s*true\s*$/mi', $layers[count($layers) - 1][1])) break;
        }
        if ($dir === $root || strlen($dir) <= strlen($root)) break;
        $parent = dirname($dir);
        if ($parent === $dir) break;
        $dir = $parent;
    }
    $wanted = ['indent_style', 'indent_size', 'tab_width', 'trim_trailing_whitespace', 'insert_final_newline', 'end_of_line'];
    $result = [];
    // Closest file wins, so apply from the top down.
    foreach (array_reverse($layers) as [$base, $text]) {
        $rel = ltrim(substr($file, strlen($base)), '/');
        $section = null;
        foreach (preg_split('/\r\n|\n|\r/', $text) as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#' || $line[0] === ';') continue;
            if ($line[0] === '[' && substr($line, -1) === ']') {
                $section = substr($line, 1, -1);
                continue;
            }
            if ($section === null || strpos($line, '=') === false) continue;
            if (!kodeweb_editorconfig_glob($section, $rel)) continue;
            [$k, $v] = array_map('trim', explode('=', $line, 2));
            $k = strtolower($k);
            if (in_array($k, $wanted, true)) $result[$k] = strtolower($v);
        }
    }
    return $result;
}

/** EditorConfig glob: no "/" matches the name at any depth; {a,b}, *, ** and ? supported. */
function kodeweb_editorconfig_glob($glob, $rel) {
    if (strpos($glob, '/') === false) {
        $glob = '**/' . $glob;
    } else {
        $glob = ltrim($glob, '/');
    }
    $re = '';
    $len = strlen($glob);
    for ($i = 0; $i < $len; $i++) {
        $c = $glob[$i];
        if ($c === '*') {
            if (($glob[$i + 1] ?? '') === '*') {
                $i++;
                if (($glob[$i + 1] ?? '') === '/') { $i++; $re .= '(?:.*/)?'; } else { $re .= '.*'; }
            } else {
                $re .= '[^/]*';
            }
        } elseif ($c === '?') {
            $re .= '[^/]';
        } elseif ($c === '{') {
            $end = strpos($glob, '}', $i);
            if ($end === false) { $re .= '\\{'; continue; }
            $alts = explode(',', substr($glob, $i + 1, $end - $i - 1));
            $re .= '(?:' . implode('|', array_map(function ($a) { return str_replace(['\\*', '\\?'], ['[^/]*', '[^/]'], preg_quote($a, '#')); }, $alts)) . ')';
            $i = $end;
        } elseif ($c === '[') {
            $end = strpos($glob, ']', $i);
            if ($end === false) { $re .= '\\['; continue; }
            $re .= '[' . str_replace('!', '^', substr($glob, $i + 1, $end - $i - 1)) . ']';
            $i = $end;
        } else {
            $re .= preg_quote($c, '#');
        }
    }
    return (bool)preg_match('#^' . $re . '$#i', $rel);
}
