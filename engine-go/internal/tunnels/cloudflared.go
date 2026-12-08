// Package tunnels is public addresses through Cloudflare (16-v0-feature-parity "Cloudflare
// tunnels"): a quick tunnel needs no account; a named tunnel runs with the user's connector
// token. cloudflared runs as a child of the engine, and enabled tunnels start again with it.
package tunnels

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
)

const releases = "https://github.com/cloudflare/cloudflared/releases/latest/download"

// Asset is the release asset for a computer ("" when Cloudflare doesn't publish one), and
// whether it's an archive.
func Asset(goos, goarch string) (string, bool) {
	a := map[string]string{"amd64": "amd64", "arm64": "arm64", "386": "386", "arm": "arm"}[goarch]
	switch {
	case a == "":
		return "", false
	case goos == "windows" && (a == "amd64" || a == "386"):
		return "cloudflared-windows-" + a + ".exe", false
	case goos == "linux":
		return "cloudflared-linux-" + a, false
	case goos == "darwin" && (a == "amd64" || a == "arm64"):
		return "cloudflared-darwin-" + a + ".tgz", true
	}
	return "", false
}

// Cloudflared finds cloudflared: SELFHOST_CLOUDFLARED, the copy downloaded before, then the
// PATH; it's downloaded from Cloudflare's releases when there's none (ADR-0015).
type Cloudflared struct {
	DataDir string
	BaseURL string // tests, mirrors
	Client  *http.Client
	Env     func(string) string

	mu    sync.Mutex
	found string
}

func (c *Cloudflared) managed() string {
	name := "cloudflared"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(c.DataDir, "tools", "cloudflared", name)
}

func runs(exe string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "--version")
	hide(cmd)
	return cmd.Run() == nil
}

// Ensure is a working cloudflared, downloading it once when needed.
func (c *Cloudflared) Ensure(ctx context.Context, log func(string)) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.found != "" {
		return c.found, nil
	}
	env := os.Getenv
	if c.Env != nil {
		env = c.Env
	}
	if configured := env("SELFHOST_CLOUDFLARED"); configured != "" {
		if runs(configured) {
			c.found = configured
			return configured, nil
		}
		return "", fmt.Errorf("SELFHOST_CLOUDFLARED points to %s, which doesn't run", configured)
	}
	if _, err := os.Stat(c.managed()); err == nil && runs(c.managed()) {
		c.found = c.managed()
		return c.found, nil
	}
	if path, err := exec.LookPath("cloudflared"); err == nil && runs(path) {
		c.found = "cloudflared"
		return c.found, nil
	}
	if err := c.download(ctx, log); err != nil {
		return "", err
	}
	c.found = c.managed()
	return c.found, nil
}

func (c *Cloudflared) download(ctx context.Context, log func(string)) error {
	asset, archive := Asset(runtime.GOOS, runtime.GOARCH)
	if asset == "" {
		return errors.New("Cloudflare doesn't publish cloudflared for this computer")
	}
	base := c.BaseURL
	if base == "" {
		base = releases
	}
	url := base + "/" + asset
	log("Downloading cloudflared from " + url)
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	client := c.Client
	if client == nil {
		client = http.DefaultClient
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("couldn't download cloudflared: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("couldn't download cloudflared (HTTP %d)", res.StatusCode)
	}
	dir := filepath.Dir(c.managed())
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	partial := filepath.Join(dir, asset+".partial")
	out, err := os.Create(partial)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, res.Body)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(partial)
		return fmt.Errorf("couldn't download cloudflared: %w", err)
	}
	if archive {
		err = download.Unpack(ctx, partial, dir, "cloudflared")
		_ = os.Remove(partial)
		if err != nil {
			return err
		}
	} else if err := os.Rename(partial, c.managed()); err != nil {
		return err
	}
	if runtime.GOOS != "windows" {
		_ = os.Chmod(c.managed(), 0o755)
	}
	if !runs(c.managed()) {
		return errors.New("the downloaded cloudflared doesn't run on this computer")
	}
	log("cloudflared is ready")
	return nil
}
