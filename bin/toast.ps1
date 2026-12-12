param([ValidateSet('Show','Focus')]$Action)
$ErrorActionPreference = 'Stop'
if ($Action -eq 'Focus') {
    $Target = $env:ALEKTOR_ACTIVATE | ConvertFrom-Json
    $Window = $null
    try {
        $ParentId = $Target.pid
        for ($i = 0; $i -lt 6 -and $ParentId; $i++) {
            $Candidate = Get-Process -Id $ParentId -ErrorAction SilentlyContinue
            if ($Candidate.MainWindowHandle) { $Window = $Candidate; break }
            $ParentId = (Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$ParentId)").ParentProcessId
        }
        if (!$Window -and $Target.windowTitle) {
            $Window = Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Contains($Target.windowTitle) } | Select-Object -First 1
        }
        if (!$Window) {
            $Window = Get-Process -Name $Target.app,WindowsTerminal,Code,powershell,cmd -ErrorAction SilentlyContinue |
                Where-Object MainWindowHandle | Sort-Object { $_.ProcessName -ne $Target.app } | Select-Object -First 1
        }
        if ($Window) {
            Add-Type @'
using System;
using System.Runtime.InteropServices;
public class AlektorWindow {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
            [AlektorWindow]::ShowWindowAsync($Window.MainWindowHandle, 9) | Out-Null
            [AlektorWindow]::SetForegroundWindow($Window.MainWindowHandle) | Out-Null
        }
    } finally {
        if ($Target.desktopUrl) { Start-Process -FilePath $Target.desktopUrl }
    }
    exit 0
}

$Data = $env:ALEKTOR_TOAST | ConvertFrom-Json
try {
    if (!(Test-Path 'HKCU:\Software\Classes\alektor-open')) { throw 'No activation handler' }
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $Title = [Security.SecurityElement]::Escape($Data.title)
    $Message = [Security.SecurityElement]::Escape($Data.message)
    $Uri = $Data.uri
    $Xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $Xml.LoadXml(@"
<toast activationType="protocol" launch="$Uri">
  <visual><binding template="ToastGeneric"><text>$Title</text><text>$Message</text></binding></visual>
  <actions><action activationType="protocol" content="Open" arguments="$Uri"/></actions>
  <audio silent="true"/>
</toast>
"@)
    $Toast = [Windows.UI.Notifications.ToastNotification]::new($Xml)
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Alektor.Notify').Show($Toast)
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $Icon = New-Object Windows.Forms.NotifyIcon
    $Icon.Icon = [Drawing.SystemIcons]::Information
    $Icon.Visible = $true
    $Icon.Add_BalloonTipClicked({
        & (Get-Command node.exe).Source (Join-Path $env:USERPROFILE '.alektor\alektor.js') _open $Data.uri
    })
    $Icon.ShowBalloonTip(8000, $Data.title, $Data.message, 'Info')
    $Until = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $Until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 100 }
    $Icon.Dispose()
}
