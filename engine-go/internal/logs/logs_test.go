package logs

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestWriteTailAndFollow(t *testing.T) {
	dir := t.TempDir()
	w := NewWriter(dir, "dep1")
	w.Write("stdout", "one\r\ntwo\nthr")
	w.System("note")
	page := Tail(dir, 10)
	if len(page.Lines) != 3 || page.Lines[1].Text != "two" || page.Lines[2].Stream != "system" || page.Lines[0].DeploymentID != "dep1" {
		t.Fatalf("%+v", page.Lines)
	}
	w.Write("stdout", "ee\n")
	next := After(dir, page.Cursor, 10)
	if len(next.Lines) != 1 || next.Lines[0].Text != "three" {
		t.Fatalf("%+v", next)
	}
	if again := After(dir, next.Cursor, 10); len(again.Lines) != 0 || again.Cursor != next.Cursor {
		t.Fatalf("%+v", again)
	}
	long := strings.Repeat("é", MaxLineChars+5)
	w.Line("stderr", long)
	last := After(dir, next.Cursor, 10)
	if len(last.Lines) != 2 || len([]rune(last.Lines[1].Text)) != 5 {
		t.Fatalf("split into %d", len(last.Lines))
	}
}

// Rotated segments are zstd: Node's zlib reads them (the TypeScript engine's reader).
func TestRotatedSegmentsAreReadableByNode(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "20260101-0000.ndjson"), []byte(`{"ts":1,"stream":"stdout","text":"old"}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	w := NewWriter(dir, "")
	w.System("new")
	if _, err := os.Stat(filepath.Join(dir, "20260101-0000.ndjson.zst")); err != nil {
		t.Fatal("old segment wasn't compressed")
	}
	page := Tail(dir, 10)
	if len(page.Lines) != 2 || page.Lines[0].Text != "old" {
		t.Fatalf("%+v", page.Lines)
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("no node")
	}
	out, err := exec.Command("node", "-e",
		`process.stdout.write(require("node:zlib").zstdDecompressSync(require("node:fs").readFileSync(process.argv[1])))`,
		filepath.Join(dir, "20260101-0000.ndjson.zst")).Output()
	if err != nil || !strings.Contains(string(out), `"old"`) {
		t.Fatalf("%s %v", out, err)
	}
}
