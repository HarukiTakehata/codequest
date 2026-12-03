// cq-inspector is the internal c2w container daemon.
//
// It listens only on the guest virtual NIC, requires a per-session bearer token,
// and exposes the minimal inspect/exec/file API used by the classic judge.
// Keep this program dependency-free so it can be built as a static binary.
package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const version = "0.1.0"

var (
	token = os.Getenv("CQ_INSPECTOR_TOKEN")
	port  = envInt("CQ_INSPECTOR_PORT", 8123)
	roots = splitRoots(os.Getenv("CQ_INSPECTOR_ROOTS"))
)

func envInt(name string, fallback int) int {
	value, err := strconv.Atoi(os.Getenv(name))
	if err != nil || value <= 0 {
		return fallback
	}
	return value
}

func splitRoots(value string) []string {
	if strings.TrimSpace(value) == "" {
		value = "/workspace:/tmp:/home/student:/opt/cq-inspector"
	}
	var result []string
	for _, item := range strings.Split(value, ":") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		result = append(result, filepath.Clean(item))
	}
	return result
}

func safePath(input string) (string, bool) {
	if !filepath.IsAbs(input) {
		return "", false
	}
	clean := filepath.Clean(input)
	for _, root := range roots {
		if clean == root || strings.HasPrefix(clean, root+string(os.PathSeparator)) {
			return clean, true
		}
	}
	return "", false
}

type statResponse struct {
	Path    string `json:"path"`
	Exists  bool   `json:"exists"`
	Kind    string `json:"kind,omitempty"`
	Size    int64  `json:"size,omitempty"`
	Mode    string `json:"mode,omitempty"`
	MtimeMs int64  `json:"mtimeMs,omitempty"`
}

type entryResponse struct {
	Name string `json:"name"`
	Kind string `json:"kind,omitempty"`
	Size int64  `json:"size,omitempty"`
}

type listResponse struct {
	Path    string          `json:"path"`
	Entries []entryResponse `json:"entries"`
}

type readResponse struct {
	Path          string `json:"path"`
	Size          int64  `json:"size"`
	Truncated     bool   `json:"truncated"`
	ContentBase64 string `json:"contentBase64"`
}

type importRequest struct {
	Path      string `json:"path"`
	Content64 string `json:"contentBase64"`
	Mode      string `json:"mode,omitempty"`
	Mkdirp    bool   `json:"mkdirp,omitempty"`
	Overwrite bool   `json:"overwrite,omitempty"`
}

type exportResponse struct {
	Path          string `json:"path"`
	Size          int64  `json:"size"`
	Format        string `json:"format"`
	ContentBase64 string `json:"contentBase64"`
}

type processInfo struct {
	PID     int    `json:"pid"`
	PPID    int    `json:"ppid,omitempty"`
	Name    string `json:"name,omitempty"`
	Command string `json:"command"`
	State   string `json:"state,omitempty"`
}

type portInfo struct {
	Protocol string `json:"protocol"`
	Address  string `json:"address"`
	Port     int    `json:"port"`
	State    string `json:"state,omitempty"`
}

type execRequest struct {
	Cmd            string `json:"cmd"`
	Cmd64          string `json:"cmd64"`
	Stdin          string `json:"stdin"`
	Stdin64        string `json:"stdin64"`
	Cwd            string `json:"cwd"`
	TimeoutMs      int    `json:"timeoutMs"`
	MaxStdoutBytes int    `json:"maxStdoutBytes"`
	MaxStderrBytes int    `json:"maxStderrBytes"`
}

type execResponse struct {
	StdoutBase64    string `json:"stdoutBase64"`
	StderrBase64    string `json:"stderrBase64"`
	ExitCode        int    `json:"exitCode"`
	TimedOut        bool   `json:"timedOut"`
	StdoutTruncated bool   `json:"stdoutTruncated"`
	StderrTruncated bool   `json:"stderrTruncated"`
	DurationMs      int64  `json:"durationMs"`
}

type apiErrorBody struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	var body apiErrorBody
	body.Error.Code = code
	body.Error.Message = message
	writeJSON(w, status, body)
}

func authorized(r *http.Request) bool {
	return token != "" && r.Header.Get("Authorization") == "Bearer "+token
}

func withAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !authorized(r) {
			writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing or invalid inspector token")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func kindOf(info os.FileInfo) string {
	mode := info.Mode()
	switch {
	case mode&os.ModeSymlink != 0:
		return "symlink"
	case info.IsDir():
		return "dir"
	case mode.IsRegular():
		return "file"
	default:
		return "other"
	}
}

func handleStat(w http.ResponseWriter, path string) {
	clean, ok := safePath(path)
	if !ok {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "path is outside the allowed roots")
		return
	}
	info, err := os.Lstat(clean)
	if errors.Is(err, os.ErrNotExist) {
		writeJSON(w, http.StatusOK, statResponse{Path: clean, Exists: false})
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "STAT_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, statResponse{
		Path: clean, Exists: true, Kind: kindOf(info), Size: info.Size(),
		Mode: fmt.Sprintf("%o", info.Mode().Perm()), MtimeMs: info.ModTime().UnixMilli(),
	})
}

func handleList(w http.ResponseWriter, dir string, limit int) {
	clean, ok := safePath(dir)
	if !ok {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "directory is unavailable")
		return
	}
	entries, err := os.ReadDir(clean)
	if err != nil {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "directory is unavailable")
		return
	}
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	result := listResponse{Path: clean, Entries: make([]entryResponse, 0, min(len(entries), limit))}
	for index, entry := range entries {
		if index >= limit {
			break
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		result.Entries = append(result.Entries, entryResponse{
			Name: entry.Name(), Kind: kindOf(info), Size: info.Size(),
		})
	}
	writeJSON(w, http.StatusOK, result)
}

func handleRead(w http.ResponseWriter, path string, maxBytes int64) {
	clean, ok := safePath(path)
	if !ok {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "file is unavailable")
		return
	}
	if maxBytes <= 0 || maxBytes > 16*1024*1024 {
		maxBytes = 1024 * 1024
	}
	file, err := os.Open(clean)
	if err != nil {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "file is unavailable")
		return
	}
	defer file.Close()
	info, _ := file.Stat()
	data, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "READ_FAILED", err.Error())
		return
	}
	truncated := int64(len(data)) > maxBytes
	if truncated {
		data = data[:maxBytes]
	}
	size := int64(len(data))
	if info != nil {
		size = info.Size()
	}
	writeJSON(w, http.StatusOK, readResponse{
		Path: clean, Size: size, Truncated: truncated, ContentBase64: base64.StdEncoding.EncodeToString(data),
	})
}

func handleExport(w http.ResponseWriter, path string, maxBytes int64) {
	clean, ok := safePath(path)
	if !ok {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "file is unavailable")
		return
	}
	if maxBytes <= 0 || maxBytes > 16*1024*1024 {
		maxBytes = 1024 * 1024
	}
	file, err := os.Open(clean)
	if err != nil {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "file is unavailable")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "READ_FAILED", err.Error())
		return
	}
	if int64(len(data)) > maxBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "BODY_TOO_LARGE", "file exceeds export limit")
		return
	}
	info, _ := file.Stat()
	var size int64 = int64(len(data))
	if info != nil {
		size = info.Size()
	}
	writeJSON(w, http.StatusOK, exportResponse{
		Path: clean, Size: size, Format: "raw-base64", ContentBase64: base64.StdEncoding.EncodeToString(data),
	})
}

func handleImport(w http.ResponseWriter, req importRequest) {
	clean, ok := safePath(req.Path)
	if !ok {
		writeError(w, http.StatusForbidden, "PATH_DENIED", "path is outside the allowed roots")
		return
	}
	data, err := base64.StdEncoding.DecodeString(req.Content64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid base64 content")
		return
	}
	if _, err := os.Stat(clean); err == nil && !req.Overwrite {
		writeError(w, http.StatusConflict, "ALREADY_EXISTS", "file already exists")
		return
	}
	if req.Mkdirp {
		_ = os.MkdirAll(filepath.Dir(clean), 0o755)
	}
	mode := os.FileMode(0o644)
	if req.Mode != "" {
		if parsed, err := strconv.ParseUint(req.Mode, 8, 32); err == nil {
			mode = os.FileMode(parsed)
		}
	}
	if err := os.WriteFile(clean, data, mode); err != nil {
		writeError(w, http.StatusInternalServerError, "WRITE_FAILED", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": clean})
}

func handleProcesses(w http.ResponseWriter) {
	dirs, err := os.ReadDir("/proc")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "PROC_FAILED", err.Error())
		return
	}
	result := make([]processInfo, 0, 64)
	for _, dir := range dirs {
		pid, err := strconv.Atoi(dir.Name())
		if err != nil {
			continue
		}
		base := filepath.Join("/proc", dir.Name())
		comm, _ := os.ReadFile(filepath.Join(base, "comm"))
		rawCmd, _ := os.ReadFile(filepath.Join(base, "cmdline"))
		stat, _ := os.ReadFile(filepath.Join(base, "stat"))
		ppid := 0
		state := ""
		if index := bytes.LastIndexByte(stat, ')'); index >= 0 && index+2 < len(stat) {
			fields := strings.Fields(string(stat[index+2:]))
			if len(fields) >= 2 {
				state = fields[0]
				ppid, _ = strconv.Atoi(fields[1])
			}
		}
		result = append(result, processInfo{
			PID: pid, PPID: ppid, State: state,
			Name:    strings.TrimSpace(string(comm)),
			Command: strings.TrimSpace(strings.ReplaceAll(string(rawCmd), "\x00", " ")),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"processes": result})
}

func parseHexPort(value string) int {
	value = strings.TrimSpace(value)
	if index := strings.LastIndex(value, ":"); index >= 0 {
		value = value[index+1:]
	}
	parsed, err := strconv.ParseInt(value, 16, 32)
	if err != nil {
		return 0
	}
	return int(parsed)
}

func parseNetFile(path, protocol, listenState string) []portInfo {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	result := make([]portInfo, 0, 8)
	for index, line := range strings.Split(string(data), "\n") {
		if index == 0 {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		if listenState != "" && fields[3] != listenState {
			continue
		}
		result = append(result, portInfo{
			Protocol: protocol, Address: "0.0.0.0",
			Port: parseHexPort(fields[1]), State: "listen",
		})
	}
	return result
}

func handlePorts(w http.ResponseWriter) {
	result := make([]portInfo, 0, 16)
	result = append(result, parseNetFile("/proc/net/tcp", "tcp", "0A")...)
	result = append(result, parseNetFile("/proc/net/tcp6", "tcp", "0A")...)
	result = append(result, parseNetFile("/proc/net/udp", "udp", "07")...)
	result = append(result, parseNetFile("/proc/net/udp6", "udp", "07")...)
	writeJSON(w, http.StatusOK, map[string]any{"ports": result})
}

type limitedBuffer struct {
	buffer    bytes.Buffer
	max       int
	truncated bool
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	original := len(p)
	if b.max <= 0 {
		b.max = 1024 * 1024
	}
	remaining := b.max - b.buffer.Len()
	if remaining <= 0 {
		b.truncated = true
		return original, nil
	}
	if len(p) > remaining {
		b.truncated = true
		p = p[:remaining]
	}
	_, _ = b.buffer.Write(p)
	return original, nil
}

func decodeField(encoded, plain string) (string, error) {
	if encoded != "" {
		decoded, err := base64.StdEncoding.DecodeString(encoded)
		return string(decoded), err
	}
	return plain, nil
}

func handleExec(w http.ResponseWriter, req execRequest) {
	cmdText, err := decodeField(req.Cmd64, req.Cmd)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid cmd64")
		return
	}
	if strings.TrimSpace(cmdText) == "" {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "missing cmd")
		return
	}
	stdin, err := decodeField(req.Stdin64, req.Stdin)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid stdin64")
		return
	}
	timeoutMs := req.TimeoutMs
	if timeoutMs <= 0 || timeoutMs > 120000 {
		timeoutMs = 10000
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()

	cmd := exec.CommandContext(ctx, "/bin/sh", "-c", cmdText)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Stdin = strings.NewReader(stdin)
	if req.Cwd != "" {
		clean, ok := safePath(req.Cwd)
		if !ok {
			writeError(w, http.StatusForbidden, "PATH_DENIED", "cwd is outside the allowed roots")
			return
		}
		cmd.Dir = clean
	}
	stdout := &limitedBuffer{max: req.MaxStdoutBytes}
	stderr := &limitedBuffer{max: req.MaxStderrBytes}
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	started := time.Now()
	err = cmd.Run()
	duration := time.Since(started)
	timedOut := errors.Is(ctx.Err(), context.DeadlineExceeded)
	exitCode := 0
	if err != nil {
		var exitError *exec.ExitError
		if errors.As(err, &exitError) {
			exitCode = exitError.ExitCode()
		} else if timedOut {
			exitCode = 124
		} else {
			exitCode = 1
		}
	}
	if timedOut && exitCode == 0 {
		exitCode = 124
	}
	writeJSON(w, http.StatusOK, execResponse{
		StdoutBase64: base64.StdEncoding.EncodeToString(stdout.buffer.Bytes()),
		StderrBase64: base64.StdEncoding.EncodeToString(stderr.buffer.Bytes()),
		ExitCode:     exitCode, TimedOut: timedOut,
		StdoutTruncated: stdout.truncated, StderrTruncated: stderr.truncated,
		DurationMs: duration.Milliseconds(),
	})
}

func readBody(r *http.Request) ([]byte, error) {
	const maxBody = 2 * 1024 * 1024
	return io.ReadAll(io.LimitReader(r.Body, maxBody+1))
}

func decodeJSON(r *http.Request, target any) error {
	body, err := readBody(r)
	if err != nil {
		return err
	}
	if len(body) > 2*1024*1024 {
		return errors.New("body too large")
	}
	return json.Unmarshal(body, target)
}

func queryInt(r *http.Request, name string, fallback int64) int64 {
	parsed, err := strconv.ParseInt(r.URL.Query().Get(name), 10, 64)
	if err != nil {
		return fallback
	}
	return parsed
}

func handleAction(w http.ResponseWriter, r *http.Request, action string) {
	query := r.URL.Query()
	switch action {
	case "health":
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "version": version})
	case "stat":
		handleStat(w, query.Get("path"))
	case "list":
		handleList(w, query.Get("path"), int(queryInt(r, "limit", 200)))
	case "read":
		handleRead(w, query.Get("path"), queryInt(r, "maxBytes", 1024*1024))
	case "export":
		handleExport(w, query.Get("path"), queryInt(r, "maxBytes", 1024*1024))
	case "ports":
		handlePorts(w)
	case "processes":
		handleProcesses(w)
	case "import":
		if err := r.ParseForm(); err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid form")
			return
		}
		handleImport(w, importRequest{
			Path: r.Form.Get("path"), Content64: r.Form.Get("content64"),
			Mkdirp: r.Form.Get("mkdirp") == "1", Overwrite: r.Form.Get("overwrite") == "1",
		})
	case "exec":
		if r.Method == http.MethodPost && strings.Contains(r.Header.Get("Content-Type"), "application/json") {
			var req execRequest
			if err := decodeJSON(r, &req); err != nil {
				writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
				return
			}
			handleExec(w, req)
			return
		}
		if err := r.ParseForm(); err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid form")
			return
		}
		timeout, _ := strconv.Atoi(r.Form.Get("timeoutMs"))
		maxOut, _ := strconv.Atoi(r.Form.Get("maxStdoutBytes"))
		maxErr, _ := strconv.Atoi(r.Form.Get("maxStderrBytes"))
		handleExec(w, execRequest{
			Cmd64: r.Form.Get("cmd64"), Cmd: r.Form.Get("cmd"),
			Stdin64: r.Form.Get("stdin64"), Stdin: r.Form.Get("stdin"),
			Cwd: r.Form.Get("cwd"), TimeoutMs: timeout,
			MaxStdoutBytes: maxOut, MaxStderrBytes: maxErr,
		})
	default:
		writeError(w, http.StatusNotFound, "NOT_FOUND", "unknown inspector action")
	}
}

func main() {
	log.SetOutput(io.Discard)
	if token == "" {
		fmt.Fprintln(os.Stderr, "CQ_INSPECTOR_TOKEN is required")
		os.Exit(1)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/v1/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "version": version})
	})
	mux.HandleFunc("/v1/processes", func(w http.ResponseWriter, _ *http.Request) { handleProcesses(w) })
	mux.HandleFunc("/v1/ports", func(w http.ResponseWriter, _ *http.Request) { handlePorts(w) })
	mux.HandleFunc("/v1/fs/stat", func(w http.ResponseWriter, r *http.Request) {
		handleStat(w, r.URL.Query().Get("path"))
	})
	mux.HandleFunc("/v1/fs/list", func(w http.ResponseWriter, r *http.Request) {
		handleList(w, r.URL.Query().Get("path"), int(queryInt(r, "limit", 200)))
	})
	mux.HandleFunc("/v1/fs/read", func(w http.ResponseWriter, r *http.Request) {
		handleRead(w, r.URL.Query().Get("path"), queryInt(r, "maxBytes", 1024*1024))
	})
	mux.HandleFunc("/v1/fs/export", func(w http.ResponseWriter, r *http.Request) {
		handleExport(w, r.URL.Query().Get("path"), queryInt(r, "maxBytes", 1024*1024))
	})
	mux.HandleFunc("/v1/fs/import", func(w http.ResponseWriter, r *http.Request) {
		var req importRequest
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
			return
		}
		handleImport(w, req)
	})
	mux.HandleFunc("/v1/shell/exec", func(w http.ResponseWriter, r *http.Request) {
		var req execRequest
		if err := decodeJSON(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
			return
		}
		handleExec(w, req)
	})
	mux.HandleFunc("/cgi-bin/inspector", func(w http.ResponseWriter, r *http.Request) {
		handleAction(w, r, r.URL.Query().Get("action"))
	})

	server := &http.Server{
		Addr:              net.JoinHostPort("0.0.0.0", strconv.Itoa(port)),
		Handler:           withAuth(mux),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    8192,
		ErrorLog:          log.New(io.Discard, "", 0),
	}

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM)
	go func() {
		<-signals
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()

	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
