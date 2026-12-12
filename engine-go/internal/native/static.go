package native

import (
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var contentTypes = map[string]string{
	".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
	".map": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
	".xml": "application/xml; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
	".ttf": "font/ttf", ".wasm": "application/wasm", ".pdf": "application/pdf",
	".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg",
}

var separators = regexp.MustCompile(`[\\/]+`)

// ResolveRequestPath maps a URL path to a file under root, or "" if it would escape it or is
// hidden. Dotfiles are never served (a project folder may hold `.env`).
func ResolveRequestPath(root, urlPath string) string {
	raw, _, _ := strings.Cut(urlPath, "?")
	decoded, err := url.PathUnescape(raw)
	if err != nil || strings.Contains(decoded, "\x00") {
		return ""
	}
	var segments []string
	for _, s := range separators.Split(decoded, -1) {
		if s == "" {
			continue
		}
		if s == ".." || (strings.HasPrefix(s, ".") && s != ".well-known") {
			return ""
		}
		segments = append(segments, s)
	}
	file := filepath.Join(append([]string{root}, segments...)...)
	rel, err := filepath.Rel(root, file)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return ""
	}
	return file
}

func existingFile(file string) string {
	info, err := os.Stat(file)
	if err != nil {
		return ""
	}
	if info.Mode().IsRegular() {
		return file
	}
	if info.IsDir() {
		index := filepath.Join(file, "index.html")
		if i, err := os.Stat(index); err == nil && i.Mode().IsRegular() {
			return index
		}
	}
	return ""
}

// StaticHandler serves a static site: GET and HEAD only, index.html for folders, and
// index.html for unknown routes without an extension (single-page apps).
func StaticHandler(root string) http.Handler {
	abs, _ := filepath.Abs(root)
	spa := filepath.Join(abs, "index.html")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("allow", "GET, HEAD")
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		requested := ResolveRequestPath(abs, r.URL.EscapedPath())
		file := ""
		if requested != "" {
			file = existingFile(requested)
		}
		if file == "" && requested != "" && filepath.Ext(requested) == "" && existingFile(spa) != "" {
			file = spa
		}
		if file == "" {
			w.Header().Set("content-type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte("Not found"))
			return
		}
		f, err := os.Open(file)
		if err != nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		defer f.Close()
		info, _ := f.Stat()
		kind := contentTypes[strings.ToLower(filepath.Ext(file))]
		if kind == "" {
			kind = "application/octet-stream"
		}
		h := w.Header()
		h.Set("content-type", kind)
		h.Set("content-length", strconv.FormatInt(info.Size(), 10))
		h.Set("x-content-type-options", "nosniff")
		if strings.HasPrefix(kind, "text/html") {
			h.Set("cache-control", "no-cache")
		} else {
			h.Set("cache-control", "public, max-age=300")
		}
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodGet {
			_, _ = copyFile(w, f)
		}
	})
}

// RunStaticServer serves root on 127.0.0.1:$PORT, as an app's process. Returns an exit code.
func RunStaticServer(root string) int {
	port, err := strconv.Atoi(os.Getenv("PORT"))
	if root == "" || err != nil || port <= 0 {
		fmt.Fprintln(os.Stderr, "usage: PORT=<port> static-server <root>")
		return 2
	}
	l, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	abs, _ := filepath.Abs(root)
	fmt.Printf("Serving %s on http://127.0.0.1:%d\n", abs, port)
	if err := http.Serve(l, StaticHandler(abs)); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}
