; Added to electron-builder's NSIS script (electron-builder.yml, nsis.include).

; The engine is installed apart from the app (ADR-0059), with its own entry in Settings > Apps,
; so uninstalling the app leaves it running. v1.0.0 shipped the engine inside the app instead:
; uninstalling (not the uninstall an update runs first) removes what that left, if it's still
; there. The data folders stay (deleteAppDataOnUninstall: false).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; Its engine and supervisor ran from copies outside the install folder, so the installer's own
    ; check doesn't stop them. Stopping the supervisor stops the apps it runs.
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.Path.StartsWith('$LOCALAPPDATA\SelfHost Helper\engine\', 'CurrentCultureIgnoreCase')} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $0
    Sleep 500
    RMDir /r "$LOCALAPPDATA\SelfHost Helper\engine"
    ; Its login item (Electron's app.setLoginItemSettings, name "SelfHost Helper engine").
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SelfHost Helper engine"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "SelfHost Helper engine"
  ${endIf}
!macroend
