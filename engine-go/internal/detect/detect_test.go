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

	// Python (ADR-0037, ADR-0047).
	"py-fastapi-uvlock": {
		"pyproject.toml":  "[project]\nname = \"My API\"\nrequires-python = \">=3.10,<3.13\"\ndependencies = [\"fastapi[standard]>=0.110\", \"sqlalchemy\"]\n",
		"uv.lock":         "",
		"app/main.py":     "from fastapi import FastAPI\napi: FastAPI = FastAPI()\n",
		".env.example":    "DATABASE_URL=\nPORT=8000\nSECRET_KEY=changeme\n",
		".python-version": "# pinned\n3.12.4\n",
	},
	"py-fastapi-src": {
		"requirements.txt": "fastapi==0.115 # web\n-r base.txt\nhypercorn\n",
		"src/main.py":      "app = FastAPI()",
	},
	"py-starlette-guess": {"requirements.txt": "starlette\nuvicorn[standard]\n", "main.py": "print(1)"},
	"py-django-gunicorn": {
		"requirements.txt":   "Django>=5\ngunicorn\n",
		"manage.py":          "os.environ.setdefault(\"DJANGO_SETTINGS_MODULE\", \"mysite.settings\")",
		"mysite/wsgi.py":     "",
		"mysite/settings.py": "",
	},
	"py-django-dev": {"requirements.txt": "django", "manage.py": "", "Pipfile": "[packages]\nflask = \"*\"\n"},
	"py-flask-factory": {
		"pyproject.toml":  "[tool.poetry]\nname = \"factory\"\n[tool.poetry.dependencies]\npython = \"^3.11\"\nFlask = {version = \"3\", extras = [\"Async\"]}\n",
		"web/__init__.py": "def create_app():\n  pass\n",
	},
	"py-flask-gunicorn": {"requirements.txt": "flask\ngunicorn", "app.py": "application = Flask(__name__)"},
	"py-streamlit":      {"requirements.txt": "streamlit", "dashboard.py": "import streamlit as st"},
	"py-streamlit-none": {"requirements.txt": "streamlit"},
	"py-bot":            {"requirements.txt": "discord.py\naiohttp", "bot.py": "", "main.py": ""},
	"py-scripts": {
		"pyproject.toml": "[build-system]\nrequires = [\"hatchling\"]\n[project]\nname = \"tool\"\n[project.scripts]\nzeta = \"tool:main\"\nalpha = \"tool:other\"\n",
	},
	"py-build-backend": {"pyproject.toml": "[build-system]\nrequires = [\"setuptools\"]\n", "main.py": ""},
	"py-nothing":       {"setup.py": ""},
	"py-entry-only":    {"app.py": "print('hi')"},
	"py-poetry-lock-groups": {
		"pyproject.toml":   "[tool.poetry]\nname = \"p\"\npackage-mode = false\n[tool.poetry.dependencies]\npython = \"~3.11\"\nflask = \"*\"\n[build-system]\nrequires=[]\n",
		"poetry.lock":      "[[package]]\nname = \"Flask\"\nversion = \"3.0.3\"\ngroups = [\"main\"]\n\n[[package]]\nname = \"pytest\"\nversion = \"8\"\ngroups = [\"dev\"]\n\n[[package]]\nname = \"pywin32\"\nversion = \"306\"\ngroups = [\"main\"]\nmarkers = {main = \"sys_platform == 'win32'\"}\n\n[[package]]\nname = \"lib\"\nversion = \"1\"\ngroups = [\"main\"]\n[package.source]\ntype = \"git\"\nurl = \"https://example.com/lib.git\"\nresolved_reference = \"abc123\"\n",
		"requirements.txt": "flask",
		"main.py":          "",
	},
	"py-poetry-lock-old": {
		"pyproject.toml": "[tool.poetry]\nname = \"old\"\n[tool.poetry.dependencies]\npython = \"^3.10\"\nrequests = {version = \"2\", extras = [\"socks\"]}\ncolorama = {version = \"*\", markers = \"sys_platform == 'win32'\"}\n[build-system]\nrequires=[]\n",
		"poetry.lock":    "[[package]]\nname = \"requests\"\nversion = \"2.32.0\"\n[package.dependencies]\nidna = \"*\"\nPySocks = {version = \"*\", optional = true}\n[package.extras]\nsocks = [\"PySocks (>=1.5.6)\"]\n\n[[package]]\nname = \"idna\"\nversion = \"3.7\"\n\n[[package]]\nname = \"pysocks\"\nversion = \"1.7.1\"\n\n[[package]]\nname = \"colorama\"\nversion = \"0.4.6\"\n\n[[package]]\nname = \"black\"\nversion = \"24\"\n",
		"main.py":        "",
	},
	"py-poetry-lock-private": {
		"pyproject.toml": "[tool.poetry.dependencies]\nx = \"*\"\n",
		"poetry.lock":    "[[package]]\nname = \"x\"\nversion = \"1\"\ngroups = [\"main\"]\n[package.source]\ntype = \"legacy\"\nurl = \"https://pypi.example\"\n",
		"main.py":        "",
	},
	"py-pipfile-lock": {
		"Pipfile":      "[packages]\nrequests = \"*\"\n[requires]\npython_version = \"3.11\"\n",
		"Pipfile.lock": `{"_meta":{},"default":{"zeta":{"version":"== 1.0"},"requests":{"version":"==2.32.0","markers":"python_version >= '3.8'"},"lib":{"git":"https://example.com/l.git","ref":"deadbeef"}},"develop":{"pytest":{"version":"==8"}}}`,
		"main.py":      "",
	},
	"py-pipfile-lock-bad": {"Pipfile.lock": `{"default":{"x":{"version":">=1"}}}`, "main.py": ""},
	"py-pipfile-only": {
		"Pipfile": "[packages]\nzeta = \"1.2\"\nalpha = {version = \">=2\", extras = [\"a\", \"b\"], markers = \"os_name == 'nt'\"}\nbeta = \"*\"\n",
		"app.py":  "",
	},
	"py-pipfile-git": {"Pipfile": "[packages]\nx = {git = \"https://e.com/x\"}\n", "main.py": ""},
	"py-bad-toml":    {"pyproject.toml": "[project\nname=", "main.py": ""},
	"py-with-node": {
		"package.json":     `{"scripts":{"start":"node server.js"}}`,
		"requirements.txt": "requests",
	},
	"py-cpython-pin": {"requirements.txt": "", "main.py": "", ".python-version": "pypy3.10\n"},
	"py-requires-tilde": {
		"pyproject.toml": "[project]\nrequires-python = \"~=3.11\"\ndependencies = []\n",
		"main.py":        "",
	},
	"py-requires-none": {"pyproject.toml": "[project]\nrequires-python = \"<3.9\"\n", "main.py": ""},

	// Go (ADR-0038).
	"go-gin": {
		"go.mod":       "module github.com/me/my-api/v2 // comment\n\ngo 1.22\ntoolchain go1.23.4\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n\tgolang.org/x/net v0.1.0 // indirect\n)\n",
		"main.go":      "package main\nfunc main() { r.Run() }\n",
		"main_test.go": "package main",
		".env.example": "PORT=8080\nDB_URL=\n",
	},
	"go-cmd": {
		"go.mod":              "module example.com/tool\ngo 1.21.3\nrequire github.com/go-chi/chi/v5 v5.0.0\n",
		"cmd/tool/main.go":    "package main\nos.Getenv(\"PORT\")",
		"cmd/worker/main.go":  "// worker\npackage main",
		"cmd/Other/main.go":   "package main",
		"internal/lib/lib.go": "package lib",
		"examples/x/main.go":  "package main",
		"_old/main.go":        "package main",
	},
	"go-vendored-nomain": {"go.mod": "module x\n", "vendor/modules.txt": "", "lib.go": "package lib"},
	"go-no-module":       {"go.mod": "go 1.22rc1\n", "pkg/server/main.go": "package main", "pkg/a-b/main.go": "package main"},
	"go-with-node":       {"go.mod": "module web", "main.go": "package main", "package.json": `{"scripts":{"start":"node x.js"}}`},

	// Java (ADR-0040).
	"java-spring-maven": {
		"pom.xml": `<project><!-- <artifactId>commented</artifactId> -->
  <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.4.0</version></parent>
  <artifactId>demo</artifactId>
  <properties><java.version>17</java.version><x>1</x><bad>2</other></properties>
  <dependencies><dependency><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies>
</project>`,
		".mvn/wrapper/maven-wrapper.properties": "distributionUrl=https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.6/apache-maven-3.9.6-bin.zip\r\n",
		".env.example":                          "SERVER_PORT=8080\nSPRING_DATASOURCE_URL=\n",
	},
	"java-plain-maven": {
		"pom.xml": `<project><artifactId>tool</artifactId><version>${revision}</version>
<properties><revision>1.2</revision><maven.compiler.release>${jdk}</maven.compiler.release><jdk>1.8</jdk></properties>
<build><finalName>${project.artifactId}-app</finalName></build></project>`,
		".java-version": "  \n",
		".sdkmanrc":     "java=17.0.9-tem\n",
	},
	"java-maven-war":     {"pom.xml": "<project><artifactId>w</artifactId><packaging>war</packaging></project>"},
	"java-maven-modules": {"pom.xml": "<project><artifactId>m</artifactId><modules><module>api</module><module>core</module></modules></project>"},
	"java-maven-noname":  {"pom.xml": "<project><version>1</version><properties><java.version>${missing}</java.version></properties></project>", ".java-version": "21.0.2\n"},
	"java-quarkus-maven": {"pom.xml": "<project><artifactId>q</artifactId><dependencies><dependency><artifactId>quarkus-rest</artifactId></dependency></dependencies></project>"},
	"java-spring-gradle-kts": {
		"build.gradle.kts":    "plugins {\n  id(\"org.springframework.boot\") version \"3.4.0\"\n  java\n}\n// version = \"9\"\nversion = \"0.0.1-SNAPSHOT\"\njava { toolchain { languageVersion = JavaLanguageVersion.of(25) } }\n",
		"settings.gradle.kts": "rootProject.name = \"shop\"\n",
	},
	"java-gradle-application": {
		"build.gradle":      "apply plugin: 'application'\nsourceCompatibility = JavaVersion.VERSION_1_8\napplication { mainClass = 'com.example.Main' }\n",
		"settings.gradle":   "/* rootProject.name = 'old' */\nrootProject.name = 'cli'\ninclude 'lib'\n",
		"gradle.properties": "version=2.0\n",
		"gradle/wrapper/gradle-wrapper.properties": "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.10.2-all.zip\n",
	},
	"java-gradle-plain":          {"build.gradle": "plugins { id 'java' }\njava { toolchain { languageVersion.set(JavaLanguageVersion.of(\"26\")) } }\n"},
	"java-gradle-empty-settings": {"build.gradle": "plugins { id 'java' }\n", "settings.gradle": ""},
	"java-quarkus-gradle":        {"build.gradle": "plugins { id 'io.quarkus' }\njvmToolchain(21)\n"},

	// .NET (ADR-0041).
	"dotnet-web": {
		"src/MyShop.Api/MyShop.Api.csproj":  `<Project Sdk="Microsoft.NET.Sdk.Web"><!-- <TargetFramework>net6.0</TargetFramework> --><PropertyGroup><TargetFrameworks>net8.0;net9.0;$(Extra)</TargetFrameworks></PropertyGroup></Project>`,
		"src/Worker/Worker.csproj":          `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>`,
		"tests/Api.Tests/Api.Tests.csproj":  `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>`,
		"src/Lib/Lib.fsproj":                `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>`,
		"src/MyShop.Api/bin/Debug/x.csproj": "",
		"global.json":                       "{\n  // pinned\n  \"sdk\": { \"version\": \"8.0.404\", \"rollForward\": \"latestFeature\" } /* \"url\": \"http://x\" */\n}",
		".env.example":                      "ASPNETCORE_URLS=\nConnectionStrings__Db=\n",
	},
	"dotnet-console": {
		"App.vbproj": `<Project><Sdk Name="Microsoft.NET.Sdk" /><PropertyGroup><OutputType>exe</OutputType><TargetFramework>netcoreapp3.1</TargetFramework><AssemblyName>helloWorldTool</AssemblyName></PropertyGroup></Project>`,
	},
	"dotnet-framework": {"Old.csproj": `<Project><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net48</TargetFramework></PropertyGroup></Project>`},
	"dotnet-no-tfm":    {"A.csproj": `<Project Sdk="Microsoft.NET.Sdk.Razor"><PropertyGroup><AssemblyName>$(Name)</AssemblyName></PropertyGroup></Project>`},
	"dotnet-library":   {"L.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>`, "global.json": "{bad"},
	"dotnet-tests-only": {
		"T.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" Version="17" /></ItemGroup></Project>`,
		"M.csproj": `<Project Sdk="MSTest.Sdk/3.6.0"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>`,
		"I.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><IsTestProject>TRUE</IsTestProject><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>`,
	},
	"dotnet-windows-tfm": {"W.csproj": `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFrameworks>net48;net9.0-windows</TargetFrameworks></PropertyGroup></Project>`},

	// Ruby (ADR-0043).
	"ruby-rails": {
		"Gemfile":               "source 'https://rubygems.org'\nruby '3.3.4'\ngem 'rails', '~> 7.1'\n",
		"Gemfile.lock":          "GEM\n  remote: https://rubygems.org/\n  specs:\n    railties (7.1.3)\n      thor (~> 1.0)\n    puma (6.4.2)\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  rails (~> 7.1)\n\nRUBY VERSION\n   ruby 3.3.4p94\n",
		"config/application.rb": "",
		"config/database.yml":   "",
		".env.example":          "RAILS_ENV=production\nRAILS_LOG_TO_STDOUT=1\nREDIS_URL=\n",
	},
	"ruby-jekyll":       {"Gemfile": "gem \"jekyll\"\n", "_config.yml": "", ".tool-versions": "nodejs 20\nruby 3.2.2\n"},
	"ruby-rack-puma":    {"Gemfile": "gem 'roda'\ngem 'puma'\nruby '>= 3.1'\n", "Gemfile.lock": "GEM\n  specs:\n\nRUBY VERSION\n   ruby 3.1.4p223\n", "config.ru": ""},
	"ruby-rack-rackup":  {"Gemfile": "gem 'hanami'\n", "config.ru": "", ".ruby-version": "# comment\nruby-3.4.1\n"},
	"ruby-rack-bare":    {"config.ru": "run App"},
	"ruby-sinatra":      {"Gemfile": "gem('sinatra')\ngem 'webrick'\nruby file: '.ruby-version'\n", "Gemfile.lock": "DEPENDENCIES\n  sinatra\n", "web.rb": "require 'sinatra'\nget('/') { 'hi' }\n", "app.rb": "puts 1", ".ruby-version": "3.3.6\n"},
	"ruby-sinatra-none": {"Gemfile": "gem 'sinatra'\nruby \"~> 3.3\"\n", "lib/x.rb": ""},
	"ruby-script":       {"main.rb": "puts 'hi'"},
	"ruby-gemfile-only": {"Gemfile": "gem 'rake'\n"},
	"ruby-with-node":    {"Gemfile": "gem 'foreman'\n", "Gemfile.lock": "", "app.rb": "", "package.json": `{"scripts":{"start":"node x.js"}}`},

	// PHP (ADR-0044).
	"php-laravel": {
		"composer.json": `{"name":"acme/my-shop","require":{"php":"^8.2","laravel/framework":"^11.0","ext-mbstring":"*","ext-imagick":"*","ext-Intl":"*"},"require-dev":{"phpunit/phpunit":"^10"}}`,
		"composer.lock": "{}",
		"artisan":       "",
		".env.example":  "APP_KEY=\nDB_CONNECTION=sqlite\n",
	},
	"php-symfony":       {"composer.json": `{"require":{"php":">=8.1 <8.4"},"require-dev":{"symfony/framework-bundle":"7"},"config":{"platform":{"php":"8.3.12"}}}`, "public/index.php": ""},
	"php-slim":          {"composer.json": `{"name":"slim-app","require":{"slim/slim":"4","php":"~8.5.1"}}`, "public/index.php": "", ".env.example": "PORT=1\nAPI_KEY=\n"},
	"php-plain-public":  {"public/index.php": "", ".php-version": "\n# pin\n8.3\n"},
	"php-wordpress":     {"index.php": "", "wp-load.php": ""},
	"php-composer-only": {"composer.json": `{"require":{"php":"^7.4 || ^8.0"}}`},
	"php-old":           {"composer.json": `{"require":{"php":"7.4.*"}}`, "index.php": ""},
	"php-bad-json":      {"composer.json": "{nope", "index.php": ""},
	"php-not-object":    {"composer.json": `[1,2]`, "public/index.php": ""},
	"php-constraints":   {"composer.json": `{"require":{"php":">8.4,<=8.5 | 8.*"}}`, "public/index.php": ""},
	"php-with-node":     {"composer.json": `{"require":{"laravel/framework":"11"}}`, "artisan": "", "package.json": `{"scripts":{"dev":"vite","start":"node s.js"}}`},

	// Rust (ADR-0045).
	"rust-axum": {
		"Cargo.toml":          "[package]\nname = \"my-api\"\nversion = \"0.1.0\"\n\n[dependencies]\naxum = \"0.7\"\ntokio = { version = \"1\", features = [\"full\"] }\n",
		"Cargo.lock":          "",
		"src/main.rs":         "",
		"rust-toolchain.toml": "[toolchain]\nchannel = \" 1.82.0 \"\n",
		".env.example":        "HOST=0.0.0.0\nDATABASE_URL=\n",
	},
	"rust-rocket-bins": {
		"Cargo.toml":      "[package]\nname = \"site\"\ndefault-run = \"server\"\n[dependencies]\nrocket = \"0.5\"\n[[bin]]\nname = \"server\"\npath = \"src/server.rs\"\n",
		"src/bin/tool.rs": "",
		"rust-toolchain":  "nightly-2026-01-15\n",
	},
	"rust-several-bins": {"Cargo.toml": "[package]\nname = \"multi\"\n", "src/bin/a.rs": "", "src/bin/b/main.rs": "", "rust-toolchain": "[toolchain]\nchannel = 'beta'\n"},
	"rust-one-bin":      {"Cargo.toml": "[package]\nname = \"x\"\n[dependencies]\nactix-web = \"4\"\n", "src/bin/only/main.rs": "", "Cargo.lock": ""},
	"rust-workspace":    {"Cargo.toml": "[workspace]\nmembers = [\"api\", \"core\"]\n", "Cargo.lock": ""},
	"rust-library":      {"Cargo.toml": "[package]\nname = \"lib\"\n[dependencies]\nhyper = \"1\"\n", "src/lib.rs": ""},
	"rust-bad-toml":     {"Cargo.toml": "[package\nname=", "src/main.rs": ""},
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
