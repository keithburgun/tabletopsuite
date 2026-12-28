// CCG Suite desktop launcher for Windows.
//
// Serves the site from this computer and opens it in a window. The site is built into the .exe; if an
// index.html sits next to the .exe (for example when the .exe is placed in a copy of the repository),
// that folder is served instead, so local art and an edited project.json are picked up.
//
// Build:  desktop/build.sh   (needs Go; cross-compiles from any OS)
package main

import (
	"embed"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

//go:embed all:site
var embedded embed.FS

// A fixed port keeps the address the same between runs, so decks and unpublished edits saved in the
// browser are still there next time.
const port = "47615"
const marker = "ccg-suite-desktop"

func main() {
	url := "http://127.0.0.1:" + port + "/"
	fmt.Println("CCG Suite")
	fmt.Println("---------")

	var root http.FileSystem
	source := "the copy built into this program"
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		if _, err := os.Stat(filepath.Join(dir, "index.html")); err == nil {
			root = http.Dir(dir)
			source = dir
		}
	}
	if root == nil {
		sub, err := fs.Sub(embedded, "site")
		if err != nil {
			fail("The built-in site could not be read: " + err.Error())
		}
		root = http.FS(sub)
	}

	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		if alreadyRunning(url) {
			fmt.Println("CCG Suite is already running. Opening its window again.")
			openWindow(url)
			time.Sleep(2 * time.Second)
			return
		}
		fail("Port " + port + " on this computer is in use by another program, so CCG Suite cannot start.\n" + err.Error())
	}

	files := http.FileServer(root)
	mux := http.NewServeMux()
	mux.HandleFunc("/__desktop", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, marker) })
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// Only this computer may use the server, and only under its own name (blocks DNS-rebinding tricks).
		host := r.Host
		if h, _, err := net.SplitHostPort(r.Host); err == nil {
			host = h
		}
		if host != "127.0.0.1" && host != "localhost" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		if strings.HasSuffix(r.URL.Path, ".js") { // Windows sometimes maps .js to text/plain, which breaks modules
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		}
		files.ServeHTTP(w, r)
	})

	fmt.Println("Running at " + url)
	fmt.Println("Serving    " + source)
	fmt.Println()
	fmt.Println("Keep this window open while you use CCG Suite.")
	fmt.Println("Close this window to quit.")
	go func() { time.Sleep(300 * time.Millisecond); openWindow(url) }()
	if err := http.Serve(ln, mux); err != nil {
		fail(err.Error())
	}
}

func alreadyRunning(url string) bool {
	c := http.Client{Timeout: 2 * time.Second}
	resp, err := c.Get(url + "__desktop")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 64))
	return string(b) == marker
}

// openWindow shows the site in its own window using Microsoft Edge (part of Windows 10 and 11),
// and falls back to the default browser.
func openWindow(url string) {
	switch runtime.GOOS {
	case "windows":
		if os.Getenv("CCG_BROWSER") != "default" {
			if err := exec.Command("cmd", "/c", "start", "", "msedge", "--app="+url, "--window-size=1500,950").Run(); err == nil {
				return
			}
		}
		exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		exec.Command("open", url).Start()
	default:
		exec.Command("xdg-open", url).Start()
	}
}

func fail(msg string) {
	fmt.Println()
	fmt.Println("CCG Suite could not start.")
	fmt.Println(msg)
	fmt.Println()
	fmt.Println("Press Enter to close this window.")
	fmt.Scanln()
	os.Exit(1)
}
