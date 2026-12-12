Unicode true
Name "Alektor"
OutFile "Alektor-Setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Alektor"
ShowInstDetails show
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
!define UninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\Alektor"
Function .onInit
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Alektor 2.1 • Andreas Kariavoulas • MIT$\r$\n$\r$\nQuit Claude Desktop first. Alektor adds sound and ntfy phone alerts, Node.js via winget if needed, settings backups, MCP, hooks and a tray at sign-in.$\r$\n$\r$\nTwo switches in the tray and Start menu, both ON by default:$\r$\nA. Claude Chat (notify_user)$\r$\nB. Code (Claude Code, Codex, Gemini hooks)$\r$\n$\r$\nΚλείσε πλήρως το Claude Desktop. Το Alektor προσθέτει ήχο και ειδοποιήσεις ntfy, Node.js αν λείπει, αντίγραφα ρυθμίσεων, MCP, hooks και εικονίδιο κατά τη σύνδεση.$\r$\n$\r$\nΔύο διακόπτες στο εικονίδιο και στην Έναρξη, αρχικά ενεργοί:$\r$\nΑ. Συνομιλίες Claude (notify_user)$\r$\nΒ. Κώδικας (Claude Code, Codex, Gemini)" IDOK +2
  Abort
FunctionEnd
Section
  InitPluginsDir
  SetOutPath "$INSTDIR"
  File "windows.ps1"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UninstallKey}" "DisplayName" "Alektor"
  WriteRegStr HKCU "${UninstallKey}" "Publisher" "Andreas Kariavoulas"
  WriteRegStr HKCU "${UninstallKey}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  SetOutPath "$PLUGINSDIR"
  File "alektor.tgz"
  File "qrcode.js"
  File "pair.js"
  File "windows.ps1"
  nsExec::Exec 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows.ps1"'
  Pop $0
  StrCmp $0 0 +2
  Abort
SectionEnd
Section "Uninstall"
  nsExec::Exec 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$INSTDIR\windows.ps1" -Uninstall'
  Pop $0
  StrCmp $0 0 +2
  Abort
  DeleteRegKey HKCU "${UninstallKey}"
  Delete "$INSTDIR\windows.ps1"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
