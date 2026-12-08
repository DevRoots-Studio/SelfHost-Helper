; Added to electron-builder's NSIS script (electron-builder.yml, nsis.include).

; Uninstalling, but not the uninstall an update runs first: also remove what the app set up
; outside its folder (ADR-0055, ADR-0057). The engine's data folder stays, like the app's own
; (deleteAppDataOnUninstall: false), so reinstalling finds its apps and settings again.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; The engine and the supervisor run from their copies, not from the install folder, so the
    ; installer's own check doesn't stop them. Stopping the supervisor stops the apps it runs.
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -C "Get-CimInstance -ClassName Win32_Process | ? {$$_.Path -and $$_.Path.StartsWith('$LOCALAPPDATA\SelfHost Helper\engine\', 'CurrentCultureIgnoreCase')} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $0
    Sleep 500
    RMDir /r "$LOCALAPPDATA\SelfHost Helper\engine"
    ; The login item Electron's app.setLoginItemSettings wrote (name "SelfHost Helper engine").
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SelfHost Helper engine"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "SelfHost Helper engine"
  ${endIf}
!macroend
