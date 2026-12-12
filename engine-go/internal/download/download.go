// Package download is the engine's managed downloads (10-toolchain "managed downloads"): a file
// checked against a pinned digest, and unpacked with the computer's tar.
package download

import (
	"context"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"fmt"
	"hash"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// InstallMarker is written last, so a half-finished install is never taken for a complete one.
const InstallMarker = ".selfhost-installed"

// Algorithm is the digest a download is checked against.
type Algorithm func() hash.Hash

var (
	SHA256 Algorithm = sha256.New
	SHA512 Algorithm = sha512.New
)

// Verified downloads url to file, checking it against a hex digest. Progress goes to log in
// quarter steps; a mismatch is an error.
func Verified(ctx context.Context, client *http.Client, url, digest string, algorithm Algorithm, file, what string, log func(string)) error {
	if client == nil {
		client = http.DefaultClient
	}
	log("Downloading " + what + "…")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("couldn't download %s: %w", what, err)
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("couldn't download %s (HTTP %d)", what, res.StatusCode)
	}
	out, err := os.Create(file)
	if err != nil {
		return err
	}
	h := algorithm()
	p := &progress{total: res.ContentLength, what: what, log: log}
	_, err = io.Copy(io.MultiWriter(out, h, p), res.Body)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return fmt.Errorf("couldn't download %s: %w", what, err)
	}
	if hex.EncodeToString(h.Sum(nil)) != strings.ToLower(digest) {
		return fmt.Errorf("%s download is corrupted (checksum mismatch); not installed", what)
	}
	return nil
}

type progress struct {
	total, received int64
	reported        int64
	what            string
	log             func(string)
}

func (p *progress) Write(b []byte) (int, error) {
	p.received += int64(len(b))
	if p.total > 0 {
		pct := p.received * 100 / p.total
		if pct >= p.reported+25 && pct < 100 {
			p.reported = pct
			p.log(fmt.Sprintf("Downloading %s… %d%%", p.what, pct))
		}
	}
	return len(b), nil
}

// tar is bsdtar on Windows (it ships with Windows 10 and later, and extracts zip); Git's GNU tar
// on the PATH can't.
func tar() string {
	if runtime.GOOS == "windows" {
		root := os.Getenv("SystemRoot")
		if root == "" {
			root = `C:\Windows`
		}
		return filepath.Join(root, "System32", "tar.exe")
	}
	return "tar"
}

// Unpack unpacks a .tar.gz, .tar.xz or .zip archive into a folder.
func Unpack(ctx context.Context, archive, into, what string) error {
	cmd := exec.CommandContext(ctx, tar(), "-xf", archive, "-C", into)
	hide(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("couldn't unpack %s: %v %s", what, err, strings.TrimSpace(string(out)))
	}
	return nil
}
