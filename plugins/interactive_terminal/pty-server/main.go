//go:build windows

package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/UserExistsError/conpty"
	"github.com/gorilla/websocket"
	"golang.org/x/crypto/ssh"
)

type Ticket struct {
	Created      int64    `json:"created"`
	Preset       string   `json:"preset"`
	Cwd          string   `json:"cwd"`
	Command      string   `json:"command"`
	Args         []string `json:"args"`
	ConnectionID string   `json:"connection_id"`
}

type ClientMsg struct {
	Type         string `json:"type"`
	Input        string `json:"input"`
	Cols         int    `json:"cols"`
	Rows         int    `json:"rows"`
	ConnectionID string `json:"connection_id"`
}

type ServerMsg struct {
	Type    string `json:"type"`
	Data    string `json:"data,omitempty"`
	Message string `json:"message,omitempty"`
}

type SSHConnInfo struct {
	Host     string      `json:"host"`
	Port     interface{} `json:"port"`
	Username string      `json:"username"`
	Password string      `json:"password"`
}

var (
	reTicket = regexp.MustCompile(`^[a-f0-9]{64}$`)
	reConnID = regexp.MustCompile(`^[A-Za-z0-9_]{1,64}$`)
	upgrader = websocket.Upgrader{
		ReadBufferSize:  4096,
		WriteBufferSize: 8192,
		CheckOrigin:     func(r *http.Request) bool { return true },
	}
)

func kodewebRoot() string {
	if wd, err := os.Getwd(); err == nil {
		if _, err := os.Stat(filepath.Join(wd, "config.php")); err == nil {
			return wd
		}
	}
	if exe, err := os.Executable(); err == nil {
		// plugins/interactive_terminal/pty-server.exe -> kodeweb root is ../..
		candidate := filepath.Clean(filepath.Join(filepath.Dir(exe), "..", ".."))
		if _, err := os.Stat(filepath.Join(candidate, "config.php")); err == nil {
			return candidate
		}
	}
	wd, _ := os.Getwd()
	return wd
}

func dataDir(root string) string {
	if custom := strings.TrimSpace(os.Getenv("KODEWEB_DATA_DIR")); custom != "" {
		return filepath.Clean(custom)
	}
	return filepath.Join(root, "data")
}

func connectionsDir(root string) string {
	if custom := strings.TrimSpace(os.Getenv("KODEWEB_CONNECTIONS_DIR")); custom != "" {
		return filepath.Clean(custom)
	}
	if customData := strings.TrimSpace(os.Getenv("KODEWEB_DATA_DIR")); customData != "" {
		return filepath.Join(filepath.Clean(customData), "connections")
	}
	return filepath.Join(root, "connections")
}

func keyFile(root string) string {
	if custom := strings.TrimSpace(os.Getenv("KODEWEB_KEY_FILE")); custom != "" {
		return filepath.Clean(custom)
	}
	if customData := strings.TrimSpace(os.Getenv("KODEWEB_DATA_DIR")); customData != "" {
		return filepath.Join(filepath.Clean(customData), ".key")
	}
	return filepath.Join(root, ".key")
}

func consumeTicket(root, rawTicket string) (*Ticket, error) {
	if !reTicket.MatchString(rawTicket) {
		return nil, errors.New("ticket inválido")
	}
	sum := sha256.Sum256([]byte(rawTicket))
	hashHex := hex.EncodeToString(sum[:])
	file := filepath.Join(dataDir(root), "ws_tickets", hashHex)
	b, err := os.ReadFile(file)
	if err != nil {
		return nil, errors.New("ticket não encontrado")
	}
	_ = os.Remove(file) // single use

	raw := strings.TrimSpace(string(b))
	if raw == "" {
		return nil, errors.New("ticket vazio")
	}

	now := time.Now().Unix()
	if strings.HasPrefix(raw, "{") {
		var t Ticket
		if err := json.Unmarshal([]byte(raw), &t); err != nil {
			return nil, errors.New("ticket malformado")
		}
		if t.Created < now-60 {
			return nil, errors.New("ticket expirado")
		}
		if t.Preset == "" {
			t.Preset = "shell"
		}
		return &t, nil
	}

	created, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || created < now-60 {
		return nil, errors.New("ticket expirado")
	}
	return &Ticket{Created: created, Preset: "shell"}, nil
}

// decryptKodeWeb mirrors encryption.php: base64(iv[16] + base64(aes256cbc(plaintext)))
func decryptKodeWeb(encoded string, key []byte) ([]byte, error) {
	if len(key) < 32 {
		return nil, errors.New("chave de criptografia inválida")
	}
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(encoded))
	if err != nil {
		return nil, err
	}
	if len(decoded) < aes.BlockSize {
		return nil, errors.New("dados criptografados inválidos")
	}
	iv := decoded[:aes.BlockSize]
	encB64 := string(decoded[aes.BlockSize:])
	ciphertext, err := base64.StdEncoding.DecodeString(encB64)
	if err != nil {
		return nil, err
	}
	if len(ciphertext) == 0 || len(ciphertext)%aes.BlockSize != 0 {
		return nil, errors.New("tamanho de ciphertext inválido")
	}

	block, err := aes.NewCipher(key[:32])
	if err != nil {
		return nil, err
	}
	plain := make([]byte, len(ciphertext))
	cipher.NewCBCDecrypter(block, iv).CryptBlocks(plain, ciphertext)

	// PKCS#7 unpad
	pad := int(plain[len(plain)-1])
	if pad <= 0 || pad > aes.BlockSize || pad > len(plain) {
		return nil, errors.New("padding inválido")
	}
	for i := len(plain) - pad; i < len(plain); i++ {
		if int(plain[i]) != pad {
			return nil, errors.New("padding corrompido")
		}
	}
	return plain[:len(plain)-pad], nil
}

func clampCols(c int) int {
	if c < 20 {
		return 120
	}
	if c > 500 {
		return 500
	}
	return c
}

func clampRows(r int) int {
	if r < 5 {
		return 30
	}
	if r > 200 {
		return 200
	}
	return r
}

func quoteWinArg(arg string) string {
	if arg == "" {
		return `""`
	}
	if !strings.ContainsAny(arg, " \t\"") {
		return arg
	}
	return `"` + strings.ReplaceAll(arg, `"`, `\"`) + `"`
}

func buildCommandLine(ticket *Ticket) string {
	if ticket.Preset == "shell" || ticket.Command == "" {
		if pwsh, err := exec.LookPath("pwsh.exe"); err == nil {
			return quoteWinArg(pwsh) + " -NoLogo"
		}
		if ps, err := exec.LookPath("powershell.exe"); err == nil {
			return quoteWinArg(ps) + " -NoLogo"
		}
		return "cmd.exe"
	}

	bin := strings.TrimSpace(ticket.Command)
	resolved, err := exec.LookPath(bin)
	if err == nil {
		bin = resolved
	}

	ext := strings.ToLower(filepath.Ext(bin))
	var parts []string
	if err != nil || ext == ".cmd" || ext == ".bat" {
		parts = append(parts, "cmd.exe", "/c", quoteWinArg(bin))
	} else {
		parts = append(parts, quoteWinArg(bin))
	}
	for _, a := range ticket.Args {
		parts = append(parts, quoteWinArg(a))
	}
	return strings.Join(parts, " ")
}

func sanitizeUTF8(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	return strings.ToValidUTF8(string(b), "\uFFFD")
}

type wsClient struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (c *wsClient) send(msg ServerMsg) {
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.conn.WriteJSON(msg)
}

func parsePort(v interface{}) int {
	switch val := v.(type) {
	case float64:
		if int(val) > 0 {
			return int(val)
		}
	case string:
		if p, err := strconv.Atoi(strings.TrimSpace(val)); err == nil && p > 0 {
			return p
		}
	}
	return 22
}

func handleWS(root string, w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	client := &wsClient{conn: conn}
	defer conn.Close()

	ticket, err := consumeTicket(root, r.URL.Query().Get("t"))
	if err != nil {
		client.send(ServerMsg{Type: "error", Message: "Acesso negado ao terminal. Recarregue a página."})
		return
	}

	var (
		cpty       *conpty.ConPty
		sshClient  *ssh.Client
		sshSession *ssh.Session
		sshStdin   io.WriteCloser
		started    bool
	)

	cleanup := func() {
		if cpty != nil {
			_ = cpty.Close()
			cpty = nil
		}
		if sshStdin != nil {
			_ = sshStdin.Close()
			sshStdin = nil
		}
		if sshSession != nil {
			_ = sshSession.Close()
			sshSession = nil
		}
		if sshClient != nil {
			_ = sshClient.Close()
			sshClient = nil
		}
	}
	defer cleanup()

	for {
		_, payload, err := conn.ReadMessage()
		if err != nil {
			return
		}
		var msg ClientMsg
		if err := json.Unmarshal(payload, &msg); err != nil {
			continue
		}

		switch msg.Type {
		case "start":
			if started {
				continue
			}
			started = true
			cols := clampCols(msg.Cols)
			rows := clampRows(msg.Rows)

			// The SSH connection comes only from the ticket, which a logged-in session created.
			connID := ticket.ConnectionID

			if connID != "" {
				if !reConnID.MatchString(connID) {
					client.send(ServerMsg{Type: "error", Message: "Conexão SSH inválida."})
					return
				}
				if ticket.Preset != "shell" {
					client.send(ServerMsg{Type: "error", Message: "Antigravity e Claude Code só podem ser abertos em sessões locais."})
					return
				}

				encBytes, err := os.ReadFile(filepath.Join(connectionsDir(root), connID+".enc"))
				if err != nil {
					client.send(ServerMsg{Type: "error", Message: "Conexão SSH não encontrada."})
					return
				}
				keyBytes, err := os.ReadFile(keyFile(root))
				if err != nil {
					client.send(ServerMsg{Type: "error", Message: "Chave de criptografia não encontrada."})
					return
				}
				decBytes, err := decryptKodeWeb(string(encBytes), keyBytes)
				if err != nil {
					client.send(ServerMsg{Type: "error", Message: "Erro ao descriptografar conexão SSH."})
					return
				}
				var info SSHConnInfo
				if err := json.Unmarshal(decBytes, &info); err != nil || info.Host == "" {
					client.send(ServerMsg{Type: "error", Message: "Dados de conexão SSH inválidos."})
					return
				}

				port := parsePort(info.Port)
				client.send(ServerMsg{Type: "status", Message: fmt.Sprintf("Conectando ao servidor SSH %s@%s:%d ...", info.Username, info.Host, port)})

				cfg := &ssh.ClientConfig{
					User:            info.Username,
					Auth:            []ssh.AuthMethod{ssh.Password(info.Password)},
					HostKeyCallback: ssh.InsecureIgnoreHostKey(),
					Timeout:         15 * time.Second,
				}
				addr := fmt.Sprintf("%s:%d", info.Host, port)
				sc, err := ssh.Dial("tcp", addr, cfg)
				if err != nil {
					client.send(ServerMsg{Type: "error", Message: "Erro SSH: " + err.Error()})
					return
				}
				sess, err := sc.NewSession()
				if err != nil {
					_ = sc.Close()
					client.send(ServerMsg{Type: "error", Message: "Erro ao abrir sessão SSH: " + err.Error()})
					return
				}
				modes := ssh.TerminalModes{
					ssh.ECHO:          1,
					ssh.TTY_OP_ISPEED: 14400,
					ssh.TTY_OP_OSPEED: 14400,
				}
				if err := sess.RequestPty("xterm-256color", rows, cols, modes); err != nil {
					_ = sess.Close()
					_ = sc.Close()
					client.send(ServerMsg{Type: "error", Message: "Erro ao alocar PTY SSH: " + err.Error()})
					return
				}
				stdin, err := sess.StdinPipe()
				if err != nil {
					_ = sess.Close()
					_ = sc.Close()
					client.send(ServerMsg{Type: "error", Message: "Erro stdin SSH: " + err.Error()})
					return
				}
				stdout, err := sess.StdoutPipe()
				if err != nil {
					_ = sess.Close()
					_ = sc.Close()
					client.send(ServerMsg{Type: "error", Message: "Erro stdout SSH: " + err.Error()})
					return
				}
				stderr, _ := sess.StderrPipe()
				if err := sess.Shell(); err != nil {
					_ = sess.Close()
					_ = sc.Close()
					client.send(ServerMsg{Type: "error", Message: "Erro ao iniciar shell SSH: " + err.Error()})
					return
				}

				sshClient = sc
				sshSession = sess
				sshStdin = stdin
				client.send(ServerMsg{Type: "output", Data: "\r\n\x1b[32mSSH conectado com sucesso!\x1b[0m\r\n"})
				client.send(ServerMsg{Type: "status", Message: "SSH conectado."})

				pump := func(r io.Reader) {
					buf := make([]byte, 8192)
					for {
						n, err := r.Read(buf)
						if n > 0 {
							client.send(ServerMsg{Type: "output", Data: sanitizeUTF8(buf[:n])})
						}
						if err != nil {
							return
						}
					}
				}
				go func() {
					pump(stdout)
					client.send(ServerMsg{Type: "output", Data: "\r\n\x1b[33m[Conexão SSH encerrada]\x1b[0m\r\n"})
					client.send(ServerMsg{Type: "status", Message: "Conexão SSH encerrada."})
				}()
				if stderr != nil {
					go pump(stderr)
				}
				continue
			}

			// Local Windows ConPTY session
			cwd := ticket.Cwd
			if cwd == "" {
				cwd = filepath.Dir(root)
			}
			if st, err := os.Stat(cwd); err != nil || !st.IsDir() {
				cwd = root
			}

			cmdLine := buildCommandLine(ticket)
			env := append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
			pt, err := conpty.Start(
				cmdLine,
				conpty.ConPtyWorkDir(cwd),
				conpty.ConPtyDimensions(cols, rows),
				conpty.ConPtyEnv(env),
			)
			if err != nil {
				client.send(ServerMsg{Type: "error", Message: "Erro ao iniciar ConPTY: " + err.Error()})
				return
			}
			cpty = pt
			client.send(ServerMsg{Type: "status", Message: "Terminal ConPTY iniciado."})

			go func(p *conpty.ConPty) {
				buf := make([]byte, 8192)
				for {
					n, err := p.Read(buf)
					if n > 0 {
						client.send(ServerMsg{Type: "output", Data: sanitizeUTF8(buf[:n])})
					}
					if err != nil {
						client.send(ServerMsg{Type: "output", Data: "\r\n\x1b[33m[Processo encerrado]\x1b[0m\r\n"})
						client.send(ServerMsg{Type: "status", Message: "Processo encerrado."})
						return
					}
				}
			}(pt)

		case "input":
			if msg.Input == "" {
				continue
			}
			if cpty != nil {
				_, _ = cpty.Write([]byte(msg.Input))
			} else if sshStdin != nil {
				_, _ = sshStdin.Write([]byte(msg.Input))
			}

		case "resize":
			cols := clampCols(msg.Cols)
			rows := clampRows(msg.Rows)
			if cpty != nil {
				_ = cpty.Resize(cols, rows)
			} else if sshSession != nil {
				_ = sshSession.WindowChange(rows, cols)
			}
		}
	}
}

func main() {
	// lib.php passes the port: the first free one from 28422 that no other KodeWeb install uses.
	port := flag.Int("port", 28422, "porta do servidor WebSocket")
	flag.Parse()
	if *port < 1024 || *port > 65535 {
		*port = 28422
	}

	root := kodewebRoot()
	host := "0.0.0.0"
	if os.Getenv("KODEWEB_DESKTOP") == "1" {
		host = "127.0.0.1"
	}
	addr := fmt.Sprintf("%s:%d", host, *port)

	mux := http.NewServeMux()
	// lib.php checks this before reusing the port, so another install's server is skipped.
	mux.HandleFunc("/kw-instance", func(w http.ResponseWriter, r *http.Request) {
		id, _ := os.ReadFile(filepath.Join(dataDir(root), "terminal_instance"))
		w.Header().Set("Content-Type", "text/plain")
		w.Header().Set("Connection", "close")
		fmt.Fprint(w, "kw-instance:"+strings.TrimSpace(string(id))+" go")
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		handleWS(root, w, r)
	})

	log.Printf("KodeWeb ConPTY WebSocket Server listening on %s (root: %s)\n", addr, root)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatal(err)
	}
}
