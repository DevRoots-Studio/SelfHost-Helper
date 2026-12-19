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

; Updating from v1.0.0: before the old version is uninstalled, its engine folder goes. Uninstalling
; for an update first moves every old file into $PLUGINSDIR\old-install (to roll back on failure),
; a path 4 characters longer than the install folder. v1.0.0's engine (resources\selfhost, about
; 23,600 files of node_modules) has paths of up to 258 characters, so moved they pass Windows'
; 259 and the move fails: "Failed to uninstall old application files ... : 2", every time.
; Deleted in place first, with the long-path prefix: with a user name longer than 5 letters
; they pass 259 already, which NSIS's RMDir can't delete (on CI, runneradmin's install kept the
; deepest files, the uninstall failed on them, and its error waited for a click). Nothing runs
; from there: that engine ran from copies elsewhere.
; This is electron-builder's own check that the app isn't running, then the deletion. Defining this
; macro skips electron-builder's declarations for its check (allowOnlyOneInstallerInstance.nsh),
; so they're made here.
!include "getProcessInfo.nsh"
Var pid
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
  ${if} ${FileExists} "$INSTDIR\resources\selfhost\*.*"
    DetailPrint "Removing the engine v1.0.0 shipped inside the app"
    nsExec::Exec `"$SYSDIR\cmd.exe" /C rd /s /q "\\?\$INSTDIR\resources\selfhost"`
    Pop $0
    RMDir /r "$INSTDIR\resources\selfhost"
  ${endIf}
!macroend
