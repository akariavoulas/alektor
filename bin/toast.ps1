param([ValidateSet('Show','Focus')]$Action)
$ErrorActionPreference = 'Stop'
$Session = (Get-Process -Id $PID).SessionId

function Find-AlektorWindow($Target) {
    $ParentId = $Target.pid
    $ChildStart = [DateTime]::MaxValue
    for ($i = 0; $i -lt 7 -and $ParentId; $i++) {
        $Candidate = Get-Process -Id $ParentId -ErrorAction SilentlyContinue
        if (!$Candidate -or $Candidate.SessionId -ne $Session -or $Candidate.StartTime -gt $ChildStart) { break }
        if ($i -eq 0 -and $Target.started -and $Candidate.StartTime.Ticks.ToString() -ne $Target.started) { break }
        # IntPtr.Zero is truthy in Windows PowerShell. A background
        # renderer is not the application's foregroundable window.
        if ($Candidate.MainWindowHandle -ne 0) { return $Candidate }
        $ChildStart = $Candidate.StartTime
        $ParentId = (Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$ParentId)" -ErrorAction SilentlyContinue).ParentProcessId
    }
    $Windows = @(Get-Process | Where-Object { $_.SessionId -eq $Session -and $_.MainWindowHandle -ne 0 })
    $Names = @($Target.app)
    if ($Target.app -eq 'Terminal') { $Names = @('WindowsTerminal','powershell','pwsh','cmd','conhost') }
    $Agents = @($Windows | Where-Object { $Names -contains $_.ProcessName })
    if ($Target.windowTitle) {
        $Match = @($Agents + $Windows | Where-Object { $_.MainWindowTitle.IndexOf($Target.windowTitle, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
        if ($Match) { return $Match[0] }
    }
    if ($Agents) { return $Agents[0] }
}
function Set-AlektorForeground($Handle) {
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class AlektorWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
    if ([AlektorWindow]::GetForegroundWindow() -eq $Handle) { return 'active' }
    if ([AlektorWindow]::IsIconic($Handle)) { [void][AlektorWindow]::ShowWindowAsync($Handle, 9) }
    [void][AlektorWindow]::SetForegroundWindow($Handle)
    return 'raised'
}
function Open-AlektorTarget($Target) {
    $Window = Find-AlektorWindow $Target
    if ($Window) {
        if ((Set-AlektorForeground $Window.MainWindowHandle) -eq 'active') { return }
        if ($Target.projectLink -and $Target.windowTitle -and $Window.MainWindowTitle.IndexOf($Target.windowTitle, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return }
    }
    if ($Target.desktopUrl) {
        try {
            Start-Process -FilePath $Target.desktopUrl
            return
        } catch { if ($Window) { return } }
    }
    if (!$Window -and $Target.homeUrl) { Start-Process -FilePath $Target.homeUrl }
}
if ($Action -eq 'Focus') {
    Open-AlektorTarget ($env:ALEKTOR_ACTIVATE | ConvertFrom-Json)
    exit 0
}

# Some unpackaged processes can submit a toast without Windows ever
# accepting it. Use a clickable, non-activating form if delivery failed.
function Show-AlektorCard($Data) {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
public class AlektorCard : System.Windows.Forms.Form {
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override System.Windows.Forms.CreateParams CreateParams {
        get { var p = base.CreateParams; p.ExStyle |= 0x08000080; return p; }
    }
}
'@
    $Form = New-Object AlektorCard
    $Form.ShowInTaskbar = $false
    $Form.FormBorderStyle = 'None'
    $Form.TopMost = $true
    $Form.BackColor = [Drawing.Color]::FromArgb(26,35,47)
    $Form.ForeColor = [Drawing.Color]::White
    $Form.StartPosition = 'Manual'
    $Form.ClientSize = New-Object Drawing.Size(396,146)
    $Area = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $Form.Location = New-Object Drawing.Point(($Area.Right - $Form.Width - 16),($Area.Bottom - $Form.Height - 16))
    $Open = {
        $Form.Hide()
        Start-Process -FilePath $env:ALEKTOR_NODE -WindowStyle Hidden -ArgumentList ('"' + $env:ALEKTOR_CLI + '" _open ' + $Data.uri)
        $Form.Close()
    }
    $Form.Add_Click($Open)
    foreach ($Field in @('title','message')) {
        $Label = New-Object Windows.Forms.Label
        $Label.Text = $Data.$Field
        $Label.UseMnemonic = $false
        $Label.AutoEllipsis = $true
        $Label.Cursor = [Windows.Forms.Cursors]::Hand
        if ($Field -eq 'title') {
            $Label.SetBounds(18,14,322,25)
            $Label.Font = New-Object Drawing.Font('Segoe UI',11,[Drawing.FontStyle]::Bold)
        } else {
            $Label.SetBounds(18,46,360,87)
            $Label.Font = New-Object Drawing.Font('Segoe UI',10)
        }
        $Label.Add_Click($Open)
        $Form.Controls.Add($Label)
    }
    $Dismiss = New-Object Windows.Forms.Button
    $Dismiss.SetBounds(350,9,34,30)
    $Dismiss.Text = 'X'
    $Dismiss.FlatStyle = 'Flat'
    $Dismiss.Add_Click({ $Form.Close() })
    $Form.Controls.Add($Dismiss)
    $Timer = New-Object Windows.Forms.Timer
    $Timer.Interval = 12000
    $Timer.Add_Tick({ $Form.Close() })
    $Timer.Start()
    try { [Windows.Forms.Application]::Run($Form) }
    finally { $Timer.Dispose(); $Form.Dispose() }
}

$Data = $env:ALEKTOR_TOAST | ConvertFrom-Json
$Uri = $Data.uri
if ($Uri -notmatch '^alektor-open:[a-f0-9]{32}$') { throw 'Invalid activation token' }
# Remember the actual source window now. Short-lived hook parents are often
# gone by the time the notification is clicked.
try {
    $Window = Find-AlektorWindow $Data.target
    if ($Window) {
        $Data.target | Add-Member -Force NoteProperty pid $Window.Id
        $Data.target | Add-Member -Force NoteProperty started $Window.StartTime.Ticks.ToString()
        [IO.File]::WriteAllText($env:ALEKTOR_TARGET_FILE, ($Data.target | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    }
} catch { } # The original target still works without a PID snapshot.
try {
    if (!(Test-Path 'HKCU:\Software\Classes\alektor-open')) { throw 'No activation handler' }
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $Title = [Security.SecurityElement]::Escape($Data.title)
    $Message = [Security.SecurityElement]::Escape($Data.message)
    $Xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $Xml.LoadXml(@"
<toast activationType="protocol" launch="$Uri">
  <visual><binding template="ToastGeneric"><text>$Title</text><text>$Message</text></binding></visual>
  <actions><action activationType="protocol" content="Open" arguments="$Uri"/></actions>
  <audio silent="true"/>
</toast>
"@)
    $Toast = [Windows.UI.Notifications.ToastNotification]::new($Xml)
    $Toast.Tag = $Uri.Substring(13,16)
    $Notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Alektor.Notify')
    if ($Notifier.Setting.ToString() -ne 'Enabled') { throw 'Toast unavailable' }
    $Notifier.Show($Toast)
    for ($i = 0; $i -lt 4; $i++) {
        Start-Sleep -Milliseconds 250
        if (!(Test-Path -LiteralPath $env:ALEKTOR_TARGET_FILE)) { return }
        $History = [Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('Alektor.Notify')
        if ($History | Where-Object Tag -EQ $Toast.Tag) { return }
    }
    throw 'Windows did not retain this notification'
} catch {
    if (Test-Path -LiteralPath $env:ALEKTOR_TARGET_FILE) { Show-AlektorCard $Data }
}
