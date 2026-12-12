param([ValidateSet('Show','Focus','Card')]$Action)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'delivery.ps1')
trap {
    Write-AlektorLog "Windows worker $Action failed" $_
    exit 1
}
Write-AlektorLog "Windows worker $Action started"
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
        } catch { Write-AlektorLog 'desktop link failed' $_; if ($Window) { return } }
    }
    if (!$Window -and $Target.homeUrl) { Start-Process -FilePath $Target.homeUrl }
}
if ($Action -eq 'Focus') {
    try {
        Open-AlektorTarget ($env:ALEKTOR_ACTIVATE | ConvertFrom-Json)
        Write-AlektorLog 'desktop activation handled'
    } catch { Write-AlektorLog 'desktop activation failed' $_; exit 1 }
    exit 0
}

# Some unpackaged processes can submit a toast without Windows ever
# accepting it. Use a clickable, non-activating form if delivery failed.
function Show-AlektorCard($Data) {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class AlektorCard : System.Windows.Forms.Form {
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    public bool DisplayOnTop() {
        // HWND_TOPMOST, SHOWWINDOW, NOACTIVATE, NOMOVE, NOSIZE.
        return SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0053) && IsWindowVisible(Handle);
    }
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
    $Area = [Windows.Forms.Screen]::FromPoint([Windows.Forms.Cursor]::Position).WorkingArea
    $Form.Location = New-Object Drawing.Point(($Area.Right - $Form.Width - 16),($Area.Bottom - $Form.Height - 16))
    $Open = {
        Write-AlektorLog 'card clicked'
        $Form.Hide()
        try {
            Start-Process -FilePath $env:ALEKTOR_NODE -WindowStyle Hidden -ArgumentList ('"' + $env:ALEKTOR_CLI + '" _open ' + $Data.uri)
        } catch { Write-AlektorLog 'card activation failed' $_ }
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
    $Timer.Add_Tick({ Write-AlektorLog 'card expired'; $Form.Close() })
    try {
        $Form.Show()
        if (!$Form.DisplayOnTop()) { throw 'Windows did not show the card' }
        $Form.Refresh()
        Write-AlektorLog 'card visible and topmost'
        $Timer.Start()
        while ($Form.Visible) {
            [Windows.Forms.Application]::DoEvents()
            Start-Sleep -Milliseconds 40
        }
    } finally { $Timer.Dispose(); $Form.Dispose() }
}

function Test-AlektorVisibleText($Element) {
    if (!$Element) { return $false }
    $Current = $Element.Current
    $Rect = $Current.BoundingRectangle
    return !$Current.IsOffscreen -and !$Rect.IsEmpty -and $Rect.Width -gt 0 -and $Rect.Height -gt 0
}

function Test-AlektorBanner($Data) {
    # History confirms acceptance only. Look for actual, on-screen text in
    # a visible Windows shell surface, never in the originating chat window.
    $Desktop = [Windows.Automation.AutomationElement]::RootElement
    $Visible = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::IsOffscreenProperty, $false)
    $Title = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Data.title)
    $Message = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Data.message)
    $Hosts = @(Get-Process -Name ShellExperienceHost,ShellHost,explorer -ErrorAction SilentlyContinue |
        Where-Object SessionId -EQ $Session | Select-Object -ExpandProperty Id)
    foreach ($Surface in $Desktop.FindAll([Windows.Automation.TreeScope]::Children, $Visible)) {
        if ($Hosts -notcontains $Surface.Current.ProcessId) { continue }
        $Scope = [Windows.Automation.TreeScope]::Descendants
        $Heading = $Surface.FindFirst($Scope, $Title)
        if (!(Test-AlektorVisibleText $Heading)) { continue }
        $Body = $Surface.FindFirst($Scope, $Message)
        if (Test-AlektorVisibleText $Body) { return $true }
    }
    return $false
}

function Confirm-AlektorBanner($Data) {
    for ($i = 0; $i -lt 4; $i++) {
        Start-Sleep -Milliseconds 200
        if (!(Test-Path -LiteralPath $env:ALEKTOR_TARGET_FILE)) { return }
        if (Test-AlektorBanner $Data) {
            Write-AlektorLog 'toast text visible'
            return 'banner-visible'
        }
    }
    Write-AlektorLog 'toast text not confirmed'
}

$Data = $env:ALEKTOR_TOAST | ConvertFrom-Json
$Uri = $Data.uri
if ($Uri -notmatch '^alektor-open:[a-f0-9]{32}$') { throw 'Invalid activation token' }
if ($Action -eq 'Card') {
    if (!(Test-Path -LiteralPath $env:ALEKTOR_TARGET_FILE)) { return }
    try {
        Show-AlektorCard $Data
    } catch {
        Write-AlektorLog 'card failed, trying native dialog' $_
        # A final, independent path if WinForms or its C# helper fails.
        try {
            $Shell = New-Object -ComObject WScript.Shell
            $Answer = $Shell.Popup($Data.message, 15, $Data.title, 0x40041)
            Write-AlektorLog 'native dialog closed'
            if ($Answer -eq 1) { & $env:ALEKTOR_NODE $env:ALEKTOR_CLI _open $Data.uri }
        } catch { Write-AlektorLog 'native dialog failed' $_; exit 1 }
    }
    exit 0
}

# Remember the actual source window now. Short-lived hook parents are often
# gone by the time the notification is clicked.
try {
    $Window = Find-AlektorWindow $Data.target
    if ($Window) {
        $Data.target | Add-Member -Force NoteProperty pid $Window.Id
        $Data.target | Add-Member -Force NoteProperty started $Window.StartTime.Ticks.ToString()
        [IO.File]::WriteAllText($env:ALEKTOR_TARGET_FILE, ($Data.target | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    }
    Write-AlektorLog "source window found=$([bool]$Window)"
} catch { Write-AlektorLog 'source window snapshot failed' $_ }
try {
    if (!(Test-Path 'HKCU:\Software\Classes\alektor-open')) {
        Write-AlektorLog 'activation handler absent'
        return
    }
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
    Write-AlektorLog "Alektor.Notify setting=$($Notifier.Setting)"
    if ($Notifier.Setting.ToString() -ne 'Enabled') { return }
    $Toast.SuppressPopup = $false
    $Notifier.Show($Toast)
    Write-AlektorLog 'toast submitted'
    try {
        $History = [Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('Alektor.Notify')
        $Accepted = [bool]($History | Where-Object Tag -EQ $Toast.Tag)
        Write-AlektorLog "toast present in history=$Accepted"
    } catch { Write-AlektorLog 'toast history unavailable' $_ }
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    Confirm-AlektorBanner $Data
} catch {
    Write-AlektorLog 'toast display or visibility check failed' $_
    # No success marker. Node will start the independent topmost card.
}
