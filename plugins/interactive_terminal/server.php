<?php
// Started by api/start-server.php from the command line only, never through the web server.
if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

use Ratchet\MessageComponentInterface;
use Ratchet\ConnectionInterface;
use Ratchet\Server\IoServer;
use Ratchet\Http\HttpServer;
use Ratchet\WebSocket\WsServer;
use Ratchet\Http\HttpServerInterface;
use Psr\Http\Message\RequestInterface;
use React\EventLoop\Loop;

require dirname(dirname(__DIR__)) . '/vendor/autoload.php';
require_once dirname(dirname(__DIR__)) . '/config.php';

class TerminalServer implements MessageComponentInterface {
    protected $clients;
    protected $processes;
    protected $tickets;

    public function __construct() {
        $this->clients = new \SplObjectStorage;
        $this->processes = [];
        $this->tickets = [];
    }

    /** Accepts the connection only with a fresh one-time ticket from api.php / start-server.php. */
    private function consumeTicket(ConnectionInterface $conn) {
        if (!isset($conn->httpRequest)) return null;
        parse_str((string)$conn->httpRequest->getUri()->getQuery(), $query);
        $ticket = $query['t'] ?? '';
        if (!is_string($ticket) || !preg_match('/^[a-f0-9]{64}$/', $ticket)) return null;
        $file = kw_data_dir() . '/ws_tickets/' . hash('sha256', $ticket);
        if (!is_file($file)) return null;
        $raw = trim((string)@file_get_contents($file));
        @unlink($file); // single use
        if ($raw === '') return null;

        // New JSON ticket format
        if ($raw[0] === '{') {
            $parsed = json_decode($raw, true);
            if (!is_array($parsed)) return null;
            $created = (int)($parsed['created'] ?? 0);
            if ($created < time() - 60) return null;
            return $parsed;
        }

        // Legacy plain-timestamp ticket format
        $created = (int)$raw;
        if ($created < time() - 60) return null;
        return [
            'created' => $created,
            'preset' => 'shell',
            'cwd' => '',
            'command' => '',
            'args' => [],
            'connection_id' => '',
        ];
    }

    private function resizeLocalPty($pid, $cols, $rows) {
        $pid = (int)$pid;
        $cols = max(20, min(500, (int)$cols));
        $rows = max(5, min(200, (int)$rows));
        if ($pid <= 0) return;

        if (PHP_OS_FAMILY === 'Linux') {
            $fd0 = "/proc/{$pid}/fd/0";
            if (@file_exists($fd0)) {
                @exec('stty -F ' . escapeshellarg($fd0) . " rows {$rows} cols {$cols} 2>/dev/null");
            }
        } elseif (PHP_OS_FAMILY === 'Darwin') {
            $tty = trim((string)@shell_exec('ps -o tty= -p ' . $pid . ' 2>/dev/null'));
            if ($tty !== '' && $tty !== '??' && preg_match('/^[A-Za-z0-9\/._-]+$/', $tty)) {
                $dev = strpos($tty, '/dev/') === 0 ? $tty : '/dev/' . $tty;
                @exec('stty -f ' . escapeshellarg($dev) . " rows {$rows} cols {$cols} 2>/dev/null");
            }
        }
    }

    public function onOpen(ConnectionInterface $conn) {
        $ticketData = $this->consumeTicket($conn);
        if ($ticketData === null) {
            $conn->send(json_encode(['type' => 'error', 'message' => 'Acesso negado ao terminal. Recarregue a página.']));
            $conn->close();
            return;
        }
        $this->clients->attach($conn);
        $this->processes[$conn->resourceId] = [];
        $this->tickets[$conn->resourceId] = $ticketData;
        echo "New connection! ({$conn->resourceId})\n";
    }

    public function onMessage(ConnectionInterface $from, $msg) {
        if (!$this->clients->contains($from)) return;
        $data = json_decode($msg, true);
        
        if (isset($data['type']) && $data['type'] === 'start') {
            $ticket = $this->tickets[$from->resourceId] ?? [];
            $cols = max(20, min(500, (int)($data['cols'] ?? 120)));
            $rows = max(5, min(200, (int)($data['rows'] ?? 30)));
            // The SSH connection comes only from the ticket, which a logged-in session created.
            $connId = (string)($ticket['connection_id'] ?? '');

            // Check for SSH Connection
            if ($connId !== '') {
                if (!preg_match('/^[A-Za-z0-9_]{1,64}$/', $connId)) {
                    $from->send(json_encode(['type' => 'error', 'message' => 'Conexão SSH inválida.']));
                    return;
                }
                
                require_once dirname(dirname(__DIR__)) . '/encryption.php';
                $file = kw_connections_dir() . '/' . $connId . '.enc';
                
                if (file_exists($file)) {
                    $encData = file_get_contents($file);
                    $decData = KodeWebEncryption::decrypt($encData);
                    if ($decData) {
                        $connInfo = json_decode($decData, true);
                        if ($connInfo && isset($connInfo['host'])) {
                            try {
                                $host = $connInfo['host'];
                                $port = !empty($connInfo['port']) ? (int)$connInfo['port'] : 22;
                                $username = $connInfo['username'];
                                $password = $connInfo['password'] ?? '';
                                
                                $from->send(json_encode(['type' => 'status', 'message' => "Conectando ao servidor SSH $username@$host:$port ..."]));
                                
                                $ssh = new \phpseclib3\Net\SSH2($host, $port);
                                if ($ssh->login($username, $password)) {
                                    $from->send(json_encode(['type' => 'output', 'data' => "\r\n\x1b[32mSSH conectado com sucesso!\x1b[0m\r\n"]));
                                    
                                    // Allocate PTY and set up interactive read
                                    $ssh->enablePTY();
                                    $ssh->setWindowSize($cols, $rows);
                                    $ssh->openShell(); // Open shell synchronously with default timeout
                                    $ssh->setTimeout(0.01); // 10ms non-blocking polling for ReactPHP
                                    
                                    $this->processes[$from->resourceId] = [
                                        'is_ssh' => true,
                                        'ssh' => $ssh
                                    ];
                                    
                                    // Timer to poll SSH for output
                                    $loop = Loop::get();
                                    $timer = $loop->addPeriodicTimer(0.05, function () use ($ssh, $from) {
                                        try {
                                            $out = $ssh->read('', \phpseclib3\Net\SSH2::READ_NEXT);
                                            if (is_string($out) && $out !== '') {
                                                $from->send(json_encode(['type' => 'output', 'data' => mb_convert_encoding($out, 'UTF-8', 'UTF-8')], JSON_INVALID_UTF8_SUBSTITUTE));
                                            } elseif ($out === true && !$ssh->isTimeout()) {
                                                // If it's true and NOT a timeout, it means the channel closed
                                                $from->send(json_encode(['type' => 'status', 'message' => 'SSH connection closed by server.']));
                                                Loop::get()->cancelTimer($timer);
                                            }
                                        } catch (\Exception $e) {
                                            $from->send(json_encode(['type' => 'error', 'message' => 'SSH Error: ' . $e->getMessage()]));
                                        }
                                    });
                                    $this->processes[$from->resourceId]['timer'] = $timer;
                                    
                                    return;
                                } else {
                                    $from->send(json_encode(['type' => 'error', 'message' => 'Falha de autenticação SSH. Verifique o usuário e senha.']));
                                    return;
                                }
                            } catch (\Exception $e) {
                                $from->send(json_encode(['type' => 'error', 'message' => 'Erro SSH: ' . $e->getMessage()]));
                                return;
                            }
                        }
                    }
                }
                $from->send(json_encode(['type' => 'error', 'message' => 'Conexão SSH não encontrada ou inválida.']));
                return;
            }
            
            $is_win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
            $cwd = !empty($ticket['cwd']) && is_dir($ticket['cwd'])
                ? $ticket['cwd']
                : dirname(dirname(dirname(__DIR__)));
            $preset = (string)($ticket['preset'] ?? 'shell');

            if ($is_win) {
                if ($preset !== 'shell') {
                    $from->send(json_encode(['type' => 'error', 'message' => 'No Windows, execute o pty-server.exe para usar Antigravity ou Claude Code.']));
                    return;
                }
                $this->processes[$from->resourceId] = [
                    'is_simulated' => true,
                    'cwd' => $cwd,
                    'buffer' => ''
                ];
                $prompt = "\r\n$cwd> ";
                $welcome = "Microsoft Windows\r\n(c) Microsoft Corporation. Todos os direitos reservados.\r\n" . $prompt;
                $from->send(json_encode(['type' => 'output', 'data' => $welcome]));
                $from->send(json_encode(['type' => 'status', 'message' => 'Terminal iniciado (Modo Simulado).']));
            } else {
                $shellBin = is_executable('/bin/bash') ? '/bin/bash' : '/bin/sh';
                if ($preset === 'agy' || $preset === 'claude') {
                    $bin = trim((string)($ticket['command'] ?? $preset));
                    if ($bin === '') $bin = $preset;
                    $extraArgs = is_array($ticket['args'] ?? null) ? $ticket['args'] : [];
                    $parts = [escapeshellarg($bin)];
                    foreach ($extraArgs as $arg) {
                        $parts[] = escapeshellarg((string)$arg);
                    }
                    $execLine = 'exec ' . implode(' ', $parts);
                    // Login shell ensures user PATH (~/.local/bin, ~/.nvm, etc.) is loaded
                    $cmd = [$shellBin, '-lc', $execLine];
                } else {
                    $cmd = [$shellBin];
                }

                $env = getenv();
                if (!is_array($env)) $env = [];
                $env['TERM'] = 'xterm-256color';
                $env['COLORTERM'] = 'truecolor';
                if (empty($env['LANG'])) $env['LANG'] = 'C.UTF-8';
                if (empty($env['LC_ALL'])) $env['LC_ALL'] = 'C.UTF-8';
                $env['COLUMNS'] = (string)$cols;
                $env['LINES'] = (string)$rows;

                $descriptorspec = array(
                   0 => array("pty"),
                   1 => array("pty"),
                   2 => array("pty")
                );
                
                $process = @proc_open($cmd, $descriptorspec, $pipes, $cwd, $env, ['bypass_shell' => true]);
                
                if (is_resource($process)) {
                    stream_set_blocking($pipes[1], false);
                    if (isset($pipes[2])) stream_set_blocking($pipes[2], false);

                    $status = proc_get_status($process);
                    $childPid = (int)($status['pid'] ?? 0);
                    $this->resizeLocalPty($childPid, $cols, $rows);
                    
                    $this->processes[$from->resourceId] = [
                        'process' => $process,
                        'pipes' => $pipes,
                        'pid' => $childPid,
                    ];

                    $loop = Loop::get();
                    $connIdKey = $from->resourceId;
                    
                    $loop->addReadStream($pipes[1], function ($pipe) use ($from, $loop, $connIdKey) {
                        $out = fread($pipe, 8192);
                        if ($out !== false && $out !== '') {
                            $from->send(json_encode(['type' => 'output', 'data' => mb_convert_encoding($out, 'UTF-8', 'UTF-8')], JSON_INVALID_UTF8_SUBSTITUTE));
                        } elseif (feof($pipe)) {
                            $loop->removeReadStream($pipe);
                            $from->send(json_encode(['type' => 'output', 'data' => "\r\n\x1b[33m[Processo encerrado]\x1b[0m\r\n"]));
                            $from->send(json_encode(['type' => 'status', 'message' => 'Processo encerrado.']));
                            $this->cleanupProcess($connIdKey);
                        }
                    });

                    if (isset($pipes[2])) {
                        $loop->addReadStream($pipes[2], function ($pipe) use ($from, $loop) {
                            $out = fread($pipe, 8192);
                            if ($out !== false && $out !== '') {
                                // Ignorar os warnings de Job Control do Bash no inicio da sessão
                                $out = preg_replace('/bash: cannot set terminal process group \(\d+\): Inappropriate ioctl for device\r?\n?/', '', $out);
                                $out = preg_replace('/bash: no job control in this shell\r?\n?/', '', $out);
                                if ($out !== '') {
                                    $from->send(json_encode(['type' => 'output', 'data' => mb_convert_encoding($out, 'UTF-8', 'UTF-8')], JSON_INVALID_UTF8_SUBSTITUTE));
                                }
                            } elseif (feof($pipe)) {
                                $loop->removeReadStream($pipe);
                            }
                        });
                    }
                    
                    $from->send(json_encode(['type' => 'status', 'message' => 'Terminal PTY iniciado.']));
                } else {
                    if ($preset !== 'shell') {
                        $from->send(json_encode(['type' => 'error', 'message' => 'PTY indisponível neste servidor; Antigravity e Claude Code precisam de PTY real.']));
                        return;
                    }
                    // Fallback to simulated terminal if PTY is not supported by hosting
                    $this->processes[$from->resourceId] = [
                        'is_simulated' => true,
                        'is_linux' => true,
                        'cwd' => $cwd,
                        'buffer' => ''
                    ];
                    $prompt = "\r\n" . basename($cwd) . "$ ";
                    $welcome = "Terminal Simulado (PTY indisponível no host)\r\n" . $prompt;
                    $from->send(json_encode(['type' => 'output', 'data' => $welcome]));
                    $from->send(json_encode(['type' => 'status', 'message' => 'Terminal Simulado iniciado.']));
                }
            }
        } elseif (isset($data['type']) && $data['type'] === 'resize') {
            $cols = max(20, min(500, (int)($data['cols'] ?? 120)));
            $rows = max(5, min(200, (int)($data['rows'] ?? 30)));
            if (isset($this->processes[$from->resourceId]['is_ssh']) && isset($this->processes[$from->resourceId]['ssh'])) {
                try {
                    $this->processes[$from->resourceId]['ssh']->setWindowSize($cols, $rows);
                } catch (\Throwable $e) {
                    // ignore resize error
                }
            } elseif (!empty($this->processes[$from->resourceId]['pid'])) {
                $this->resizeLocalPty($this->processes[$from->resourceId]['pid'], $cols, $rows);
            }
        } elseif (isset($data['type']) && $data['type'] === 'input') {
            if (isset($this->processes[$from->resourceId]['is_ssh'])) {
                $ssh = $this->processes[$from->resourceId]['ssh'];
                $ssh->write($data['input']);
                return;
            } elseif (isset($this->processes[$from->resourceId]['is_simulated'])) {
                $char = $data['input'];
                if (!isset($this->processes[$from->resourceId]['buffer'])) {
                    $this->processes[$from->resourceId]['buffer'] = '';
                }
                
                if ($char === "\r") {
                    $input = trim($this->processes[$from->resourceId]['buffer']);
                    $this->processes[$from->resourceId]['buffer'] = '';
                    $cwd = $this->processes[$from->resourceId]['cwd'];
                    
                    if ($input === '') {
                        $prompt = "\r\n";
                        $prompt .= isset($this->processes[$from->resourceId]['is_linux']) ? basename($cwd) . "$ " : $cwd . "> ";
                        $from->send(json_encode(['type' => 'output', 'data' => $prompt]));
                        return;
                    }
                    
                    // echo the newline
                    $from->send(json_encode(['type' => 'output', 'data' => "\r\n"]));
                    
                    // handle cd
                    if (preg_match('/^cd\s+(.+)$/i', $input, $matches)) {
                        $new_dir = trim($matches[1]);
                        if ($new_dir === '..') {
                            $cwd = dirname($cwd);
                        } elseif (realpath($cwd . DIRECTORY_SEPARATOR . $new_dir)) {
                            $cwd = realpath($cwd . DIRECTORY_SEPARATOR . $new_dir);
                        } elseif (realpath($new_dir)) {
                            $cwd = realpath($new_dir);
                        }
                        $this->processes[$from->resourceId]['cwd'] = $cwd;
                        $prompt = "\r\n";
                        $prompt .= isset($this->processes[$from->resourceId]['is_linux']) ? basename($cwd) . "$ " : $cwd . "> ";
                        $from->send(json_encode(['type' => 'output', 'data' => $prompt]));
                        return;
                    }
                    
                    // Execute command depending on OS
                    if (isset($this->processes[$from->resourceId]['is_linux'])) {
                        $cmd = "cd " . escapeshellarg($cwd) . " && " . $input . " 2>&1";
                    } else {
                        // Windows force UTF-8
                        $cmd = "chcp 65001 >nul && cd /d " . escapeshellarg($cwd) . " && " . $input . " 2>&1";
                    }
                    
                    $out = shell_exec($cmd);
                    if ($out === null) $out = '';
                    
                    // Normalize newlines to \r\n to prevent the staircase effect in xterm.js
                    $out = str_replace("\r\n", "\n", $out);
                    $out = str_replace("\n", "\r\n", $out);
                    
                    $prompt = "\r\n";
                    $prompt .= isset($this->processes[$from->resourceId]['is_linux']) ? basename($cwd) . "$ " : $cwd . "> ";
                    
                    // We just use 'UTF-8' as the source encoding to clean any invalid bytes.
                    $from->send(json_encode(['type' => 'output', 'data' => mb_convert_encoding($out . $prompt, 'UTF-8', 'UTF-8')], JSON_INVALID_UTF8_SUBSTITUTE));
                } elseif ($char === "\t") { // Tab autocomplete in simulated mode
                    $buf = $this->processes[$from->resourceId]['buffer'];
                    $cwd = $this->processes[$from->resourceId]['cwd'];
                    $is_linux_sim = !empty($this->processes[$from->resourceId]['is_linux']);
                    $default_sep = $is_linux_sim ? '/' : DIRECTORY_SEPARATOR;

                    // Extract token at end of buffer (respecting an unclosed quote)
                    $token_start = 0;
                    $open_quote = '';
                    $len = strlen($buf);
                    for ($i = 0; $i < $len; $i++) {
                        $c = $buf[$i];
                        if ($open_quote !== '') {
                            if ($c === $open_quote) $open_quote = '';
                        } elseif ($c === '"' || $c === "'") {
                            $open_quote = $c;
                            if ($i === 0 || ctype_space($buf[$i - 1])) $token_start = $i;
                        } elseif (ctype_space($c)) {
                            $token_start = $i + 1;
                        }
                    }
                    $raw_token = substr($buf, $token_start);
                    $quote = ($open_quote !== '' && isset($raw_token[0]) && $raw_token[0] === $open_quote) ? $open_quote : '';
                    $token = $quote !== '' ? substr($raw_token, 1) : $raw_token;

                    $pos_fwd = strrpos($token, '/');
                    $pos_bwd = strrpos($token, '\\');
                    $last_sep = false;
                    if ($pos_fwd !== false && $pos_bwd !== false) $last_sep = max($pos_fwd, $pos_bwd);
                    elseif ($pos_fwd !== false) $last_sep = $pos_fwd;
                    elseif ($pos_bwd !== false) $last_sep = $pos_bwd;

                    if ($last_sep !== false) {
                        $dir_prefix = substr($token, 0, $last_sep + 1);
                        $sep = $token[$last_sep];
                        $partial = substr($token, $last_sep + 1);
                    } else {
                        $dir_prefix = '';
                        $sep = $default_sep;
                        $partial = $token;
                    }

                    if ($dir_prefix === '') {
                        $target_dir = $cwd;
                    } else {
                        $is_abs = ($dir_prefix[0] === '/' || $dir_prefix[0] === '\\' || (!$is_linux_sim && preg_match('/^[A-Za-z]:[\\\\\/]/', $dir_prefix)));
                        $target_dir = $is_abs ? $dir_prefix : rtrim($cwd, '/\\') . DIRECTORY_SEPARATOR . $dir_prefix;
                    }

                    $real_dir = @realpath($target_dir);
                    $matches = [];
                    if ($real_dir !== false && is_dir($real_dir)) {
                        $items = @scandir($real_dir);
                        if ($items !== false) {
                            $show_hidden = ($partial !== '' && $partial[0] === '.');
                            foreach ($items as $item) {
                                if ($item === '.' || $item === '..') continue;
                                if (!$show_hidden && $item[0] === '.') continue;
                                if ($partial !== '' && stripos($item, $partial) !== 0) continue;
                                $is_dir = @is_dir($real_dir . DIRECTORY_SEPARATOR . $item);
                                $matches[] = $item . ($is_dir ? $sep : '');
                            }
                            usort($matches, 'strnatcasecmp');
                        }
                    }

                    $replace_len = strlen($raw_token);
                    $apply_completion = function ($completed_path, $is_file) use ($from, &$buf, $token_start, $replace_len, $quote) {
                        $needs_quote = ($quote !== '' || strpos($completed_path, ' ') !== false);
                        if ($needs_quote) {
                            $q = $quote !== '' ? $quote : '"';
                            $formatted = $is_file ? ($q . $completed_path . $q) : ($q . $completed_path);
                        } else {
                            $formatted = $completed_path;
                        }
                        $this->processes[$from->resourceId]['buffer'] = substr($buf, 0, $token_start) . $formatted;
                        $erase = str_repeat("\x08 \x08", $replace_len);
                        $from->send(json_encode(['type' => 'output', 'data' => $erase . $formatted], JSON_INVALID_UTF8_SUBSTITUTE));
                    };

                    if (count($matches) === 1) {
                        $m = $matches[0];
                        $is_dir = (substr($m, -1) === '/' || substr($m, -1) === '\\');
                        $apply_completion($dir_prefix . $m, !$is_dir);
                    } elseif (count($matches) > 1) {
                        $common = $matches[0];
                        for ($i = 1; $i < count($matches); $i++) {
                            $j = 0;
                            $max = min(strlen($common), strlen($matches[$i]));
                            while ($j < $max && strtolower($common[$j]) === strtolower($matches[$i][$j])) $j++;
                            $common = substr($common, 0, $j);
                        }
                        if (strlen($common) > strlen($partial)) {
                            $apply_completion($dir_prefix . $common, false);
                        } else {
                            $prompt = $is_linux_sim ? basename($cwd) . "$ " : $cwd . "> ";
                            $list_out = "\r\n" . implode("  ", $matches) . "\r\n" . $prompt . $buf;
                            $from->send(json_encode(['type' => 'output', 'data' => $list_out], JSON_INVALID_UTF8_SUBSTITUTE));
                        }
                    }
                } elseif ($char === "\x7f" || $char === "\x08") { // Backspace
                    if (strlen($this->processes[$from->resourceId]['buffer']) > 0) {
                        $this->processes[$from->resourceId]['buffer'] = substr($this->processes[$from->resourceId]['buffer'], 0, -1);
                        // Send backspace sequence to terminal to erase character
                        $from->send(json_encode(['type' => 'output', 'data' => "\x08 \x08"]));
                    }
                } else {
                    $this->processes[$from->resourceId]['buffer'] .= $char;
                    // Echo character back to terminal
                    $from->send(json_encode(['type' => 'output', 'data' => mb_convert_encoding($char, 'UTF-8', 'ISO-8859-1')], JSON_INVALID_UTF8_SUBSTITUTE));
                }
            } elseif (isset($this->processes[$from->resourceId]['pipes'])) {
                fwrite($this->processes[$from->resourceId]['pipes'][0], $data['input']);
            }
        }
    }

    public function onClose(ConnectionInterface $conn) {
        $this->clients->detach($conn);
        $this->cleanupProcess($conn->resourceId);
        unset($this->tickets[$conn->resourceId]);
        echo "Connection {$conn->resourceId} has disconnected\n";
    }

    public function onError(ConnectionInterface $conn, \Exception $e) {
        echo "An error has occurred: {$e->getMessage()}\n";
        $conn->close();
        $this->cleanupProcess($conn->resourceId);
        unset($this->tickets[$conn->resourceId]);
    }

    private function cleanupProcess($id) {
        if (isset($this->processes[$id])) {
            $loop = Loop::get();
            if (isset($this->processes[$id]['timer'])) {
                $loop->cancelTimer($this->processes[$id]['timer']);
            }
            if (isset($this->processes[$id]['is_ssh'])) {
                if (isset($this->processes[$id]['ssh'])) {
                    $this->processes[$id]['ssh']->disconnect();
                }
            } elseif (isset($this->processes[$id]['pipes'])) {
                $is_win = strtoupper(substr(PHP_OS, 0, 3)) === 'WIN';
                if (!$is_win) {
                    if (is_resource($this->processes[$id]['pipes'][1])) $loop->removeReadStream($this->processes[$id]['pipes'][1]);
                    if (isset($this->processes[$id]['pipes'][2]) && is_resource($this->processes[$id]['pipes'][2])) $loop->removeReadStream($this->processes[$id]['pipes'][2]);
                }
                foreach ($this->processes[$id]['pipes'] as $p) {
                    if (is_resource($p)) @fclose($p);
                }
            }
            if (isset($this->processes[$id]['process']) && is_resource($this->processes[$id]['process'])) {
                @proc_terminate($this->processes[$id]['process']);
                @proc_close($this->processes[$id]['process']);
            }
        }
        unset($this->processes[$id]);
    }
}

/**
 * Answers GET /kw-instance with this install's id (plugins/interactive_terminal/lib.php checks
 * it before using the port); every other request goes on to the WebSocket server.
 */
class InstanceRoute implements HttpServerInterface {
    private $ws;
    private $idFile;
    private $probes;

    public function __construct(HttpServerInterface $ws, string $idFile) {
        $this->ws = $ws;
        $this->idFile = $idFile;
        $this->probes = new \SplObjectStorage;
    }

    public function onOpen(ConnectionInterface $conn, RequestInterface $request = null) {
        if ($request && $request->getUri()->getPath() === '/kw-instance') {
            $this->probes->attach($conn);
            $body = 'kw-instance:' . trim((string)@file_get_contents($this->idFile)) . ' php';
            $conn->send("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: " . strlen($body) . "\r\nConnection: close\r\n\r\n" . $body);
            $conn->close();
            return;
        }
        $this->ws->onOpen($conn, $request);
    }

    public function onMessage(ConnectionInterface $from, $msg) {
        if (!$this->probes->contains($from)) $this->ws->onMessage($from, $msg);
    }

    public function onClose(ConnectionInterface $conn) {
        if ($this->probes->contains($conn)) {
            $this->probes->detach($conn);
            return;
        }
        $this->ws->onClose($conn);
    }

    public function onError(ConnectionInterface $conn, \Exception $e) {
        if ($this->probes->contains($conn)) {
            $conn->close();
            return;
        }
        $this->ws->onError($conn, $e);
    }
}

// Port from lib.php (the first free one from 28422 that no other install is using).
$port = (int)($argv[1] ?? 0);
if ($port < 1024 || $port > 65535) $port = 28422;
// Desktop app: only this computer. Web installs keep 0.0.0.0 (the browser connects to host:port over http).
$address = kw_is_desktop() ? '127.0.0.1' : '0.0.0.0';
$server = IoServer::factory(
    new HttpServer(
        new InstanceRoute(
            new WsServer(
                new TerminalServer()
            ),
            kw_data_dir() . DIRECTORY_SEPARATOR . 'terminal_instance'
        )
    ),
    $port,
    $address
);

echo "Terminal WebSocket Server running on port {$port}\n";
$server->run();
