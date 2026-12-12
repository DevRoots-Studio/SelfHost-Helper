package install

import "strings"

// Windows only: the install folder on the user's PATH (so `selfhost` works in a new terminal),
// and an entry in Settings → Apps, whose Uninstall runs `selfhost.exe uninstall`.

// UninstallKey is the Settings → Apps entry.
const UninstallKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\SelfHostEngine`

// UserPathScript is PowerShell that adds (or removes) $env:SELFHOST_INSTALL_DIR in the user's
// PATH. .NET's SetEnvironmentVariable keeps the value's type and tells open programs it changed;
// the folder comes in through the environment, so it needs no quoting.
func UserPathScript(add bool) string {
	keep := `($p -split ';') | Where-Object { $_ -and ($_.TrimEnd('\') -ne $d.TrimEnd('\')) }`
	parts := "@(" + keep + ")"
	if add {
		parts += " + $d"
	}
	return strings.Join([]string{
		"$d = $env:SELFHOST_INSTALL_DIR",
		"$p = [Environment]::GetEnvironmentVariable('Path', 'User')",
		"if ($null -eq $p) { $p = '' }",
		"[Environment]::SetEnvironmentVariable('Path', (" + parts + ") -join ';', 'User')",
	}, "; ")
}

// UninstallEntry is the values of the Settings → Apps entry: name, type, data.
func UninstallEntry(l Layout, version string) [][3]string {
	return [][3]string{
		{"DisplayName", "REG_SZ", "SelfHost Engine"},
		{"DisplayVersion", "REG_SZ", version},
		{"Publisher", "REG_SZ", "DevRoots Studio"},
		{"DisplayIcon", "REG_SZ", l.Exe},
		{"InstallLocation", "REG_SZ", l.Dir},
		{"UninstallString", "REG_SZ", `"` + l.Exe + `" uninstall`},
		{"NoModify", "REG_DWORD", "1"},
		{"NoRepair", "REG_DWORD", "1"},
	}
}

func addUninstallEntry(l Layout, version string, run Run) error {
	for _, v := range UninstallEntry(l, version) {
		if err := run("reg", "add", UninstallKey, "/v", v[0], "/t", v[1], "/d", v[2], "/f"); err != nil {
			return err
		}
	}
	return nil
}
