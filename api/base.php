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
 * Resolves a path relative to the workspace. Any ".." segment is refused, so the
 * result can never leave WORKSPACE_ROOT (no str_replace tricks like "....//").
 */
function get_absolute_path($relativePath) {
    $relativePath = (string)$relativePath;
    if (strpos($relativePath, "\0") !== false) {
        throw new KodeWebPathException("Caminho inválido.");
    }
    $segments = [];
    foreach (preg_split('#[\\\\/]+#', $relativePath) as $seg) {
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
    return ltrim(substr($absPath, strlen($root)), '/\\');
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

function connect_ftp($connInfo) {
    $host = $connInfo['host'];
    $port = !empty($connInfo['port']) ? (int)$connInfo['port'] : 21;
    $username = $connInfo['username'];
    $password = $connInfo['password'];
    
    if (!function_exists('ftp_connect')) {
        throw new Exception("Extensão FTP não está habilitada no PHP.");
    }
    
    $ftp = @ftp_connect($host, $port, 10);
    if (!$ftp) {
        $error = error_get_last();
        $msg = $error ? $error['message'] : "Desconhecido";
        @file_put_contents(kw_data_dir() . '/ftp_error.log', date('Y-m-d H:i:s') . " - Connect Error ($host:$port): $msg\n", FILE_APPEND);
        throw new Exception("Não foi possível conectar ao servidor FTP $host:$port.");
    }
    
    if (!@ftp_login($ftp, $username, $password)) {
        $error = error_get_last();
        $msg = $error ? $error['message'] : "Desconhecido";
        @file_put_contents(kw_data_dir() . '/ftp_error.log', date('Y-m-d H:i:s') . " - Login Error ($username@$host): $msg\n", FILE_APPEND);
        throw new Exception("Falha na autenticação FTP para o usuário $username.");
    }
    
    ftp_pasv($ftp, true);
    return $ftp;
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
