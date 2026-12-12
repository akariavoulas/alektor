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
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Alektor • Andreas Kariavoulas • MIT$\r$\n$\r$\nSound and ntfy phone alerts when AI needs approval or finishes. Installs Node.js LTS via winget if needed. Backs up agent settings, adds hooks, MCP, Start shortcuts and a tray icon at sign-in.$\r$\n$\r$\nΉχος και ειδοποιήσεις ntfy όταν ο agent ζητά έγκριση ή τελειώνει. Εγκαθιστά Node.js αν λείπει, κρατά αντίγραφα ρυθμίσεων και προσθέτει hooks, MCP, συντομεύσεις και εικονίδιο κατά τη σύνδεση." IDOK +2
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
  ExecWait 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$PLUGINSDIR\windows.ps1"' $0
  StrCmp $0 0 +2
  Abort
SectionEnd
Section "Uninstall"
  ExecWait 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "$INSTDIR\windows.ps1" -Uninstall' $0
  StrCmp $0 0 +2
  Abort
  DeleteRegKey HKCU "${UninstallKey}"
  Delete "$INSTDIR\windows.ps1"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
