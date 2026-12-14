Unicode true
!include "x64.nsh"
!macro AlektorPowerShell Arguments
  ${If} ${RunningX64}
    nsExec::Exec '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ${Arguments}'
  ${Else}
    nsExec::Exec 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ${Arguments}'
  ${EndIf}
!macroend
Name "Alektor"
VIProductVersion "2.6.0.0"
VIAddVersionKey "ProductName" "Alektor"
VIAddVersionKey "ProductVersion" "2.6.0"
VIAddVersionKey "FileVersion" "2.6.0"
VIAddVersionKey "FileDescription" "Alektor Installer"
VIAddVersionKey "LegalCopyright" "Andreas Kariavoulas - MIT"
OutFile "Alektor-Setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Alektor"
ShowInstDetails show
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
!define UninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\Alektor"
Function .onInit
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Alektor 2.6.0 • Andreas Kariavoulas • MIT$\r$\n$\r$\nAlektor adds sound and ntfy phone alerts, Node.js via winget if needed, settings backups, MCP, hooks and a tray at sign-in. It checks for new or reset agent settings every five minutes.$\r$\n$\r$\nWindows may ask to read notifications. Only supported apps are checked locally. No chat text is forwarded by the sensor.$\r$\nTwo switches in the tray and Start menu, both ON by default:$\r$\nA. Claude Chat (notify_user + window sensor)$\r$\nB. Code (Claude Code, Codex, Gemini hooks)$\r$\n$\r$\nΤο Alektor προσθέτει ήχο και ειδοποιήσεις ntfy, Node.js αν λείπει, αντίγραφα ρυθμίσεων, MCP, hooks και εικονίδιο κατά τη σύνδεση. Ελέγχει τις ρυθμίσεις των εφαρμογών κάθε πέντε λεπτά.$\r$\n$\r$\nΔύο διακόπτες στο εικονίδιο και στην Έναρξη, αρχικά ενεργοί:$\r$\nΑ. Συνομιλίες Claude (notify_user)$\r$\nΒ. Κώδικας (Claude Code, Codex, Gemini)" IDOK +2
  Abort
FunctionEnd
Section
  InitPluginsDir
  SetOutPath "$INSTDIR"
  File "windows.ps1"
  File "tray.ps1"
  File "delivery.ps1"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UninstallKey}" "DisplayName" "Alektor"
  WriteRegStr HKCU "${UninstallKey}" "Publisher" "Andreas Kariavoulas"
  WriteRegStr HKCU "${UninstallKey}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  SetOutPath "$INSTDIR\Browser"
  File "browser\manifest.json"
  File "browser\rules.js"
  File "browser\watch.js"
  File "browser\worker.js"
  SetOutPath "$PLUGINSDIR"
  File "alektor.tgz"
  File "Alektor.Sensor.exe"
  File "sensor-version.txt"
  File /nonfatal "Alektor.Sensor.msix"
  File "qrcode.js"
  File "pair.js"
  File "windows.ps1"
  File "tray.ps1"
  File "delivery.ps1"
  !insertmacro AlektorPowerShell '"$PLUGINSDIR\windows.ps1"'
  Pop $0
  StrCmp $0 0 +2
  Abort
SectionEnd
Section "Uninstall"
  !insertmacro AlektorPowerShell '"$INSTDIR\windows.ps1" -Uninstall'
  Pop $0
  StrCmp $0 0 +2
  Abort
  DeleteRegKey HKCU "${UninstallKey}"
  Delete "$INSTDIR\windows.ps1"
  Delete "$INSTDIR\tray.ps1"
  Delete "$INSTDIR\delivery.ps1"
  Delete "$INSTDIR\Alektor.Sensor.exe"
  Delete "$INSTDIR\Alektor.Sensor.msix"
  Delete "$INSTDIR\browser-host.json"
  Delete "$INSTDIR\Browser\manifest.json"
  Delete "$INSTDIR\Browser\rules.js"
  Delete "$INSTDIR\Browser\watch.js"
  Delete "$INSTDIR\Browser\worker.js"
  RMDir "$INSTDIR\Browser"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
