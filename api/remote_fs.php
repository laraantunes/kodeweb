<?php
/**
 * One interface for the FTP manager over FTP or SFTP (phpseclib).
 * Paths are absolute remote paths ("/public_html/index.php").
 */
interface KodeWebRemoteFs {
    /** @return array<array{name:string,is_dir:bool,size:int}> */
    public function listDir($path);
    public function download($remote, $localFile);
    public function upload($remote, $localFile);
    public function mkdir($path);
    public function deleteFile($path);
    public function removeDir($path);
    public function rename($from, $to);
    public function isFile($path);
    public function close();
}

class KodeWebFtpFs implements KodeWebRemoteFs {
    private $ftp;

    public function __construct($ftp) { $this->ftp = $ftp; }

    public function listDir($path) {
        $items = [];
        $mlsd = @ftp_mlsd($this->ftp, $path);
        if (is_array($mlsd)) {
            foreach ($mlsd as $entry) {
                $name = $entry['name'];
                $type = $entry['type'] ?? '';
                if ($name === '.' || $name === '..' || $type === 'cdir' || $type === 'pdir') continue;
                $items[] = ['name' => $name, 'is_dir' => $type === 'dir', 'size' => isset($entry['size']) ? (int)$entry['size'] : 0];
            }
            return $items;
        }
        $rawlist = @ftp_rawlist($this->ftp, $path);
        if (!is_array($rawlist)) return $items;
        foreach ($rawlist as $line) {
            if (preg_match('/^([d\-l])[rwx\-]{9}\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+[\d:]+\s+(.+)$/', $line, $m)) {
                if ($m[3] === '.' || $m[3] === '..') continue;
                $items[] = ['name' => $m[3], 'is_dir' => ($m[1] === 'd' || $m[1] === 'l'), 'size' => (int)$m[2]];
            } elseif (preg_match('/^\d{2}\-\d{2}\-\d{2}\s+\d{2}:\d{2}[AP]M\s+(<DIR>|[\d]+)\s+(.+)$/', $line, $m)) {
                $name = trim($m[2]);
                if ($name === '.' || $name === '..') continue;
                $isDir = trim($m[1]) === '<DIR>';
                $items[] = ['name' => $name, 'is_dir' => $isDir, 'size' => $isDir ? 0 : (int)$m[1]];
            }
        }
        return $items;
    }

    public function download($remote, $localFile) { return @ftp_get($this->ftp, $localFile, $remote, FTP_BINARY); }
    public function upload($remote, $localFile) { return @ftp_put($this->ftp, $remote, $localFile, FTP_BINARY); }
    public function mkdir($path) { return @ftp_mkdir($this->ftp, $path) !== false; }
    public function deleteFile($path) { return @ftp_delete($this->ftp, $path); }
    public function removeDir($path) { return @ftp_rmdir($this->ftp, $path); }
    public function rename($from, $to) { return @ftp_rename($this->ftp, $from, $to); }
    public function isFile($path) { return @ftp_size($this->ftp, $path) != -1; }
    public function close() { @ftp_close($this->ftp); }
}

class KodeWebSftpFs implements KodeWebRemoteFs {
    private $sftp;

    public function __construct($sftp) { $this->sftp = $sftp; }

    public function listDir($path) {
        $items = [];
        $list = $this->sftp->rawlist($path === '' ? '/' : $path);
        if (!is_array($list)) return $items;
        foreach ($list as $name => $attr) {
            if ($name === '.' || $name === '..') continue;
            $type = $attr['type'] ?? null;
            $isDir = $type === NET_SFTP_TYPE_DIRECTORY;
            if ($type === NET_SFTP_TYPE_SYMLINK) {
                $isDir = $this->sftp->is_dir(rtrim($path, '/') . '/' . $name);
            }
            $items[] = ['name' => (string)$name, 'is_dir' => $isDir, 'size' => $isDir ? 0 : (int)($attr['size'] ?? 0)];
        }
        return $items;
    }

    public function download($remote, $localFile) { return $this->sftp->get($remote, $localFile) !== false; }
    public function upload($remote, $localFile) { return $this->sftp->put($remote, $localFile, \phpseclib3\Net\SFTP::SOURCE_LOCAL_FILE); }
    public function mkdir($path) { return $this->sftp->mkdir($path); }
    public function deleteFile($path) { return $this->sftp->delete($path, false); }
    public function removeDir($path) { return $this->sftp->rmdir($path); }
    public function rename($from, $to) { return $this->sftp->rename($from, $to); }
    public function isFile($path) { return $this->sftp->is_file($path); }
    public function close() { $this->sftp->disconnect(); }
}

/** Opens the connection described by a saved (or tested) FTP/SFTP connection. */
function connect_remote_fs($connInfo) {
    if (($connInfo['protocol'] ?? 'ftp') === 'sftp') {
        $port = !empty($connInfo['port']) ? (int)$connInfo['port'] : 22;
        $sftp = new \phpseclib3\Net\SFTP($connInfo['host'], $port, 10);
        try {
            $ok = $sftp->login($connInfo['username'], $connInfo['password']);
        } catch (\Throwable $e) {
            throw new Exception("Não foi possível conectar ao servidor SFTP {$connInfo['host']}:$port.");
        }
        if (!$ok) {
            throw new Exception("Falha na autenticação SFTP para o usuário {$connInfo['username']}.");
        }
        return new KodeWebSftpFs($sftp);
    }
    return new KodeWebFtpFs(connect_ftp($connInfo));
}

/** Creates every folder of a remote path ("/a/b/c" → /a, /a/b, /a/b/c), ignoring the ones that exist. */
function remote_mkdir_p(KodeWebRemoteFs $fs, $dir, array &$created = []) {
    $current = '';
    foreach (explode('/', $dir) as $part) {
        // On Windows dirname("/index.html") is "\": without this a folder named "\" was created on the server.
        if ($part === '' || $part === '.' || $part === '\\') continue;
        $current .= '/' . $part;
        if (isset($created[$current])) continue;
        $fs->mkdir($current);
        $created[$current] = true;
    }
}
