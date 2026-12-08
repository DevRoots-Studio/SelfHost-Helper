package detect

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// Folders both engines must plan the same way.
var fixtures = map[string]map[string]string{
	"plain-node": {
		"package.json": `{"name":"@me/smoke-app","version":"1.0.0","scripts":{"start":"node server.js"}}`,
		"server.js":    "require('http')",
		".env.example": "# The greeting\nGREETING=hello\nAPI_KEY=\nPORT=3000\nNAME=changeme # inline\n",
	},
	"next": {
		"package.json":      `{"dependencies":{"next":"15","react":"19"},"scripts":{"build":"next build","start":"next start"},"engines":{"node":">=20 <25"}}`,
		"package-lock.json": "{}",
	},
	"next-export": {
		"package.json":   `{"dependencies":{"next":"15"},"scripts":{"build":"next build"},"packageManager":"pnpm@9.1.0"}`,
		"next.config.js": "module.exports = { output: 'export' }",
		".nvmrc":         "v22.3.1\n",
	},
	"vite-yarn": {
		"package.json":  `{"devDependencies":{"vite":"6"},"scripts":{"build":"vite build"},"workspaces":["a"]}`,
		"yarn.lock":     "",
		".yarnrc.yml":   "",
		".node-version": "20",
	},
	"bot": {
		"package.json": `{"dependencies":{"discord.js":"14"},"main":"./bot.js"}`,
		"bot.js":       "",
	},
	"nothing-to-start": {"package.json": `{"dependencies":{"express":"5"}}`},
	"static":           {"index.html": "<h1>hi</h1>", "style.css": ""},
	"static-public":    {"public/index.html": "<h1>hi</h1>", "README.md": ""},
	"unknown":          {"README.md": "hello"},
	"bad-json":         {"package.json": "{nope", "index.html": ""},
	"skips-junk":       {"node_modules/x/index.html": "", "notes.txt": ""},
}

func writeFixtures(t *testing.T) string {
	root := t.TempDir()
	for name, files := range fixtures {
		for rel, content := range files {
			file := filepath.Join(root, name, filepath.FromSlash(rel))
			_ = os.MkdirAll(filepath.Dir(file), 0o755)
			if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
	return root
}

func TestDetectsLikeTheTypeScriptEngine(t *testing.T) {
	root := writeFixtures(t)
	tsDetect, _ := filepath.Abs("../../../apps/daemon/dist/modules/projects/detection/detect.js")
	_, nodeErr := exec.LookPath("node")
	_, distErr := os.Stat(tsDetect)
	for name := range fixtures {
		t.Run(name, func(t *testing.T) {
			got, err := Folder(filepath.Join(root, name))
			if err != nil {
				t.Fatal(err)
			}
			mine, _ := json.Marshal(got)
			if nodeErr != nil || distErr != nil {
				t.Skip("node or the built daemon (pnpm build) is missing: compared nothing")
			}
			script := `import(require("node:url").pathToFileURL(process.argv[1])).then(async (m) => process.stdout.write(JSON.stringify(await m.detectFolder(process.argv[2]))))`
			out, err := exec.Command("node", "-e", script, tsDetect, filepath.Join(root, name)).Output()
			if err != nil {
				t.Fatal(err)
			}
			var a, b any
			_ = json.Unmarshal(out, &a)
			_ = json.Unmarshal(mine, &b)
			ja, _ := json.MarshalIndent(a, "", " ")
			jb, _ := json.MarshalIndent(b, "", " ")
			if !bytes.Equal(ja, jb) {
				t.Errorf("TypeScript:\n%s\nGo:\n%s", ja, jb)
			}
		})
	}
}

func TestMissingFolder(t *testing.T) {
	if _, err := Folder(filepath.Join(t.TempDir(), "nope")); err == nil {
		t.Fatal("no error")
	} else if _, ok := err.(*FolderError); !ok {
		t.Fatalf("%T", err)
	}
}
