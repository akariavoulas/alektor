param([ValidateSet('Show','Focus','Card')]$Action)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'delivery.ps1')
trap {
    Write-AlektorLog "Windows worker $Action failed" $_
    exit 1
}
Write-AlektorLog "Windows worker $Action started"
$Session = (Get-Process -Id $PID).SessionId

function Test-AlektorEditor($Name) {
    return $Name -in @('Code','Code - Insiders','Cursor','Windsurf')
}

function Find-AlektorWindow($Target) {
    $Editor = Test-AlektorEditor $Target.app
    $ParentId = $Target.pid
    $ChildStart = [DateTime]::MaxValue
    for ($i = 0; $i -lt 7 -and $ParentId; $i++) {
        $Candidate = Get-Process -Id $ParentId -ErrorAction SilentlyContinue
        if (!$Candidate -or $Candidate.SessionId -ne $Session -or $Candidate.StartTime -gt $ChildStart) { break }
        if ($i -eq 0 -and $Target.started -and $Candidate.StartTime.Ticks.ToString() -ne $Target.started) { break }
        # IntPtr.Zero is truthy in Windows PowerShell. A background
        # renderer is not the application's foregroundable window.
        # A renderer can belong to a VS Code fork even when it reports
        # VSCODE_PID. Never select a shell or unrelated app as the editor.
        if ($Candidate.MainWindowHandle -ne 0 -and (!$Editor -or $Candidate.ProcessName -eq $Target.app -or
            ($Target.app -eq 'Code' -and (Test-AlektorEditor $Candidate.ProcessName)))) { return $Candidate }
        $ChildStart = $Candidate.StartTime
        $ParentId = (Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$ParentId)" -ErrorAction SilentlyContinue).ParentProcessId
    }
    $Windows = @(Get-Process | Where-Object { $_.SessionId -eq $Session -and $_.MainWindowHandle -ne 0 })
    $Names = @($Target.app)
    if ($Target.app -eq 'Terminal') { $Names = @('WindowsTerminal','powershell','pwsh','cmd','conhost') }
    $Agents = @($Windows | Where-Object { $Names -contains $_.ProcessName })
    if ($Target.windowTitle) {
        $Candidates = $Agents
        if (!$Editor) { $Candidates += $Windows }
        $Match = @($Candidates | Where-Object { $_.MainWindowTitle.IndexOf($Target.windowTitle, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
        if ($Match) { return $Match[0] }
    }
    if ($Agents) { return $Agents[0] }
}
function Initialize-AlektorWindow {
    if ('AlektorWindow' -as [type]) { return }
    Invoke-AlektorCompiler { Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class AlektorWindow {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern int GetPackageFamilyName(IntPtr process, ref int length, System.Text.StringBuilder family);
  public static string Package(System.Diagnostics.Process process) {
    var family = new System.Text.StringBuilder(256);
    int length = family.Capacity;
    return GetPackageFamilyName(process.Handle, ref length, family) == 0 ? family.ToString() : "";
  }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(uint processId);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@ }
}

function Test-AlektorForeground($Handle) {
    Initialize-AlektorWindow
    return [AlektorWindow]::GetForegroundWindow() -eq $Handle -and ![AlektorWindow]::IsIconic($Handle)
}

# Zero means no timeout. A missing window, an unrelated title match or
# failure to query Windows must never shorten an alert.
function Get-AlektorTimeout($Target, $Window) {
    if (!$Window -or $Window.MainWindowHandle -eq 0 -or $Window.SessionId -ne $Session) { return 0 }
    $Names = @($Target.app)
    if ($Target.app -eq 'Terminal') { $Names = @('WindowsTerminal','powershell','pwsh','cmd','conhost') }
    if ($Names -notcontains $Window.ProcessName) { return 0 }
    if ($Target.windowTitle -and $Window.MainWindowTitle.IndexOf($Target.windowTitle, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return 0 }
    if (Test-AlektorForeground $Window.MainWindowHandle) { return 5 }
    return 0
}

function Set-AlektorForeground($Handle, $ProcessId) {
    Initialize-AlektorWindow
    if (Test-AlektorForeground $Handle) { return 'active' }
    # A clicked card stands in front itself for a moment. The window it found
    # in front goes back there and still counts as the active one.
    $Front = "$Handle" -eq $env:ALEKTOR_FRONT -and ![AlektorWindow]::IsIconic($Handle)
    if ($ProcessId) { [void][AlektorWindow]::AllowSetForegroundWindow([uint32]$ProcessId) }
    if ([AlektorWindow]::IsIconic($Handle)) {
        [void][AlektorWindow]::ShowWindowAsync($Handle, 9)
        for ($i = 0; $i -lt 10 -and [AlektorWindow]::IsIconic($Handle); $i++) { Start-Sleep -Milliseconds 25 }
    }
    $Raised = [AlektorWindow]::SetForegroundWindow($Handle)
    if ($Front) { return 'active' }
    if ($Raised) { return 'raised' }
    return 'denied'
}
function Test-AlektorProtocol($Uri) {
    $Scheme = ([Uri]$Uri).Scheme
    if ($Scheme -notin @('claude','codex','iterm2')) { return $false }
    # Classic desktop handlers and per-user associations (including MSIX).
    $Key = "Registry::HKEY_CLASSES_ROOT\$Scheme"
    if ((Get-Item -LiteralPath $Key -ErrorAction SilentlyContinue).Property -contains 'URL Protocol') { return $true }
    if (Test-Path "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\$Scheme\UserChoice") { return $true }
    # MSIX may own the scheme without either registry entry above.
    if ($Scheme -in @('claude','codex')) {
        foreach ($Package in @(Get-AppxPackage -Name "*$Scheme*" -ErrorAction SilentlyContinue)) {
            $Manifest = Get-AppxPackageManifest -Package $Package.PackageFullName -ErrorAction SilentlyContinue
            if ($Manifest -and $Manifest.SelectSingleNode("//*[local-name()='Protocol' and @Name='$Scheme']")) { return $true }
        }
    }
    return $false
}

function Find-AlektorApp($Name) {
    # Never use an executable name, path or arguments supplied by an alert.
    $Applications = @{
        'Claude' = @('Claude','Claude Desktop')
        'Codex' = @('Codex','OpenAI Codex')
        'ChatGPT' = @('ChatGPT','OpenAI ChatGPT')
        'Code' = @('Visual Studio Code','Microsoft Visual Studio Code')
        'Code - Insiders' = @('Visual Studio Code - Insiders','Visual Studio Code Insiders')
        'Cursor' = @('Cursor')
        'Windsurf' = @('Windsurf')
        'Zed' = @('Zed')
        'Antigravity' = @('Antigravity','Google Antigravity')
        'Kiro' = @('Kiro')
        'LM Studio' = @('LM Studio')
        'WindowsTerminal' = @('Terminal','Windows Terminal')
    }
    if (!$Name -or !$Applications.ContainsKey($Name)) { return }
    $Entry = Get-StartApps -ErrorAction SilentlyContinue | Where-Object {
        $Applications[$Name] -contains $_.Name -and $_.AppID -match '^[\w.{}!\- ]+$'
    } | Select-Object -First 1
    if ($Entry -and !(Test-AlektorEditor $Name)) { return "shell:AppsFolder\$($Entry.AppID)" }
    # Classic installations can have a registered App Path but no menu entry.
    $Executable = @{ Claude='Claude.exe'; Codex='Codex.exe'; Code='Code.exe'; Cursor='Cursor.exe';
        Windsurf='Windsurf.exe'; 'Code - Insiders'='Code - Insiders.exe'; Zed='Zed.exe'; Kiro='Kiro.exe' }[$Name]
    if ($Executable) {
        foreach ($Hive in 'HKCU:', 'HKLM:') {
            $Key = Get-Item -LiteralPath "$Hive\Software\Microsoft\Windows\CurrentVersion\App Paths\$Executable" -ErrorAction SilentlyContinue
            if ($Key) {
                $File = ([string]$Key.GetValue('')).Trim('"')
                if ($File -and [IO.Path]::GetFileName($File) -eq $Executable -and (Test-Path -LiteralPath $File -PathType Leaf)) { return $File }
            }
        }
        if (Test-AlektorEditor $Name) {
            # VS Code's user and system installers may omit App Paths.
            $Folder = @{ Code='Microsoft VS Code'; 'Code - Insiders'='Microsoft VS Code Insiders';
                Cursor='Cursor'; Windsurf='Windsurf' }[$Name]
            foreach ($Root in @("$env:LOCALAPPDATA\Programs", $env:ProgramFiles)) {
                if (!$Root) { continue }
                $File = "$Root\$Folder\$Executable"
                if (Test-Path -LiteralPath $File -PathType Leaf) { return $File }
            }
        }
    }
    if ($Entry) { return "shell:AppsFolder\$($Entry.AppID)" }
    # Some classic installations have only a per-user shortcut.
    foreach ($Root in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))) {
        if (!$Root) { continue }
        foreach ($Label in $Applications[$Name]) {
            foreach ($File in @("$Root\$Label.lnk", "$Root\$Label\$Label.lnk")) {
                if (Test-Path -LiteralPath $File -PathType Leaf) { return $File }
            }
        }
    }
}

function Get-AlektorSensorWindow($Target) {
    if (!$Target.sensor -or !$Target.hwnd -or !$Target.pid) { return }
    Initialize-AlektorWindow
    $Handle = [IntPtr][long]$Target.hwnd
    [uint32]$OwnerId = 0
    [void][AlektorWindow]::GetWindowThreadProcessId($Handle, [ref]$OwnerId)
    if (!$OwnerId -or $OwnerId -ne $Target.pid) { return }
    $Owner = Get-Process -Id $OwnerId -ErrorAction SilentlyContinue
    if (!$Owner -or $Owner.SessionId -ne $Session) { return }
    $Catalog = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'agent-profiles.json') | ConvertFrom-Json
    if ($Target.process -eq 'Packaged') {
        $Family = [AlektorWindow]::Package($Owner)
        if ($Family -and $Catalog.Packages.$Family -eq $Target.app) { return $Handle }
        return
    }
    if ($Owner.ProcessName -ne $Target.process) { return }
    $Known = @('Claude', 'ApplicationFrameHost') + @($Catalog.Agents.Processes) + @($Catalog.Browsers.PSObject.Properties.Name)
    if ($Owner.ProcessName -notin $Known) { return }
    return $Handle
}

# A browser tab must belong to this window's tab strip. Never select a tab
# control inside web content, use a title, or send a keyboard shortcut.
function Get-AlektorTab($Handle, $RuntimeId) {
    if (!$RuntimeId -or $RuntimeId -notmatch '^-?\d+(\.-?\d+){1,30}$') { return }
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $Root = [Windows.Automation.AutomationElement]::FromHandle($Handle)
    $Type = [Windows.Automation.AutomationElement]::ControlTypeProperty
    $Condition = [Windows.Automation.PropertyCondition]::new($Type, [Windows.Automation.ControlType]::TabItem)
    $Walker = [Windows.Automation.TreeWalker]::RawViewWalker
    foreach ($Tab in $Root.FindAll([Windows.Automation.TreeScope]::Descendants, $Condition)) {
        if (($Tab.GetRuntimeId() -join '.') -ne $RuntimeId) { continue }
        $Parent = $Walker.GetParent($Tab)
        for ($i = 0; $Parent -and $i -lt 32; $i++) {
            if ($Parent.Current.ControlType -eq [Windows.Automation.ControlType]::Document) { return }
            if ($Parent.Equals($Root)) { return $Tab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern) }
            $Parent = $Walker.GetParent($Parent)
        }
    }
}

function Get-AlektorSensorTimeout($Target) {
    if ($Target.background) { return 0 }
    $Handle = Get-AlektorSensorWindow $Target
    if (!$Handle -or !(Test-AlektorForeground $Handle)) { return 0 }
    if ($Target.tab) {
        $Tab = Get-AlektorTab $Handle $Target.tab
        if (!$Tab -or !$Tab.Current.IsSelected) { return 0 }
    }
    return 5
}

function Open-AlektorTarget($Target) {
    if ($Target.sensor) {
        $Exact = Get-AlektorSensorWindow $Target
        if ($Exact) {
            $Result = Set-AlektorForeground $Exact $Target.pid
            Write-AlektorLog "source window focus=$Result"
            if ($Target.tab) {
                try {
                    $Tab = Get-AlektorTab $Exact $Target.tab
                    if ($Tab) { $Tab.Select(); Write-AlektorLog 'source tab selected' }
                    else { Write-AlektorLog 'source tab unavailable' }
                } catch { Write-AlektorLog 'source tab unavailable' $_ }
            }
            return
        }
        $Target.PSObject.Properties.Remove('pid')
    }
    $Window = Find-AlektorWindow $Target
    $Editor = Test-AlektorEditor $Target.app
    if ($Window) {
        $Result = Set-AlektorForeground $Window.MainWindowHandle $Window.Id
        Write-AlektorLog "source window focus=$Result"
        # Never follow a focus attempt with an external open. A title can
        # change, and Windows may decline foreground activation.
        if ($Editor -or (Test-AlektorEditor $Window.ProcessName) -or $Result -eq 'active') { return }
    }
    $Registered = $false
    if (!$Editor -and $Target.desktopUrl) {
        try {
            $Registered = Test-AlektorProtocol $Target.desktopUrl
            if ($Registered) {
                Start-Process -FilePath $Target.desktopUrl
                Write-AlektorLog 'desktop app link opened'
                return
            }
        } catch { Write-AlektorLog 'desktop link failed' $_ }
    }
    if ($Window) { return }
    $Installed = Find-AlektorApp $Target.app
    if ($Installed) {
        if ($Installed.StartsWith('shell:AppsFolder\')) {
            Start-Process explorer.exe -ArgumentList ('"' + $Installed + '"')
        } elseif ($Editor -and $Installed.EndsWith('.exe') -and $Target.projectDir -match '^[A-Za-z]:\\[^\\":\x00-\x1f][^":\x00-\x1f]*$' -and
            $Target.projectDir -notin @($HOME, $env:USERPROFILE) -and (Test-Path -LiteralPath $Target.projectDir -PathType Container)) {
            # Node resolved this hook directory locally. Pass it as one
            # quoted argument to the installed editor, never to a URI handler.
            Start-Process -FilePath $Installed -ArgumentList ('"' + $Target.projectDir + '"')
        } else { Start-Process -FilePath $Installed }
        Write-AlektorLog 'installed app launched'
        return
    }
    if (!$Registered -and $Target.browserUrl) {
        Start-Process -FilePath $Target.browserUrl
        Write-AlektorLog 'no desktop app found, opened web fallback'
    }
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
function Start-AlektorCardTimer($Form, [int]$Seconds) {
    if ($Seconds -le 0) { return }
    $Timer = New-Object Windows.Forms.Timer
    $Timer.Interval = 1000 * $Seconds
    $Timer.Add_Tick({ Write-AlektorLog 'foreground card expired'; $Form.Close() })
    $Timer.Start()
    return $Timer
}

# Runs inside the click, while the card still stands in front.
function Open-AlektorCardTarget($Data) {
    $Exact = Get-AlektorSensorWindow $Data.target
    # Run from the clicked card when it already holds a validated HWND.
    if ($Exact -and !$Data.target.background) {
        Remove-Item -LiteralPath $env:ALEKTOR_TARGET_FILE -ErrorAction SilentlyContinue
        Open-AlektorTarget $Data.target
        return
    }
    # Extension clicks must return through the broker to reach that tab. Its
    # window is raised here, because a browser may not bring itself forward.
    # Without a known window, pass the right on so that the browser may.
    if ($Exact) { Write-AlektorLog "source window focus=$(Set-AlektorForeground $Exact $Data.target.pid)" }
    elseif ($Data.target.background) { [void][AlektorWindow]::AllowSetForegroundWindow([uint32]::MaxValue) }
    $Node = Start-Process -FilePath $env:ALEKTOR_NODE -WindowStyle Hidden -PassThru -ArgumentList ('"' + $env:ALEKTOR_CLI + '" _open ' + $Data.uri)
    # A program started by the foreground process may raise a window. Stay in
    # front, unseen, until it has done so.
    [void]$Node.WaitForExit(5000)
}

function Show-AlektorCard($Data, [int]$Seconds) {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    Invoke-AlektorCompiler { Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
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
'@ }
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
    $Choice = @{ Open = $false }
    $Open = {
        if ($Choice.Open) { return }
        $Choice.Open = $true
        Write-AlektorLog 'card clicked'
        try {
            # A click lets this process bring a window forward, but only until
            # the pointer is over another window. Stand in front first: the
            # foreground process keeps that right while the card is open, so
            # the agent is opened here and not after the card has gone.
            Initialize-AlektorWindow
            $env:ALEKTOR_FRONT = "$([AlektorWindow]::GetForegroundWindow())"
            $Form.Opacity = 0
            [void][AlektorWindow]::SetForegroundWindow($Form.Handle)
            if ($Lease) { $Lease.Dispose() }
            Open-AlektorCardTarget $Data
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
    $Dismiss.Add_Click({ Write-AlektorLog 'card dismissed'; $Form.Close() })
    $Form.Controls.Add($Dismiss)
    $Timer = $null
    $Lease = $null
    try {
        $Form.Show()
        if (!$Form.DisplayOnTop()) { throw 'Windows did not show the card' }
        $Form.Refresh()
        Write-AlektorLog "card visible and topmost timeout=$Seconds"
        # Withdraw the unconfirmed toast only after its replacement is
        # visible, so two persistent copies cannot linger in the shell.
        if (!$Data.target.sensor) {
            try {
                [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
                [Windows.UI.Notifications.ToastNotificationManager]::History.Remove($Data.uri.Substring(13,16), 'Alektor', 'Alektor.Notify')
            } catch { Write-AlektorLog 'toast withdrawal unavailable' $_ }
        }
        if (!(Test-Path -LiteralPath $env:ALEKTOR_TARGET_FILE)) { return }
        $Timer = Start-AlektorCardTimer $Form $Seconds
        if (!$Timer) {
            # Protect this live activation from old-token cleanup until
            # the user closes the card. Do not poll an idle desktop.
            $Lease = [IO.File]::OpenRead($env:ALEKTOR_TARGET_FILE)
        }
        [Windows.Forms.Application]::Run($Form)
    } finally {
        if ($Timer) { $Timer.Dispose() }
        if ($Lease) { $Lease.Dispose() }
        $Form.Dispose()
    }
    if (!$Choice.Open) {
        Remove-Item -LiteralPath $env:ALEKTOR_TARGET_FILE -ErrorAction SilentlyContinue
    }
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

function New-AlektorToastXml($Data, [int]$Seconds) {
    $Uri = $Data.uri
    $Title = [Security.SecurityElement]::Escape($Data.title)
    $Message = [Security.SecurityElement]::Escape($Data.message)
    $Lifetime = if ($Seconds -gt 0) { 'duration="short"' } else { 'scenario="reminder" duration="long"' }
    return @"
<toast $Lifetime activationType="protocol" launch="$Uri">
  <visual><binding template="ToastGeneric"><text>$Title</text><text>$Message</text></binding></visual>
  <actions><action activationType="protocol" content="Open" arguments="$Uri"/></actions>
  <audio silent="true"/>
</toast>
"@
}

$Seconds = 0
$Data = $env:ALEKTOR_TOAST | ConvertFrom-Json
$Uri = $Data.uri
if ($Uri -notmatch '^alektor-open:[a-f0-9]{32}$') { throw 'Invalid activation token' }
if ($Action -eq 'Card') {
    if (!(Test-Path -LiteralPath $env:ALEKTOR_TARGET_FILE)) { return }
    # Use the same foreground snapshot as the toast, even if the user
    # switched windows while Windows was trying to display the banner.
    try {
        if ($Data.target.sensor) {
            # Sensor activation files deliberately contain no window metadata.
            $Seconds = Get-AlektorSensorTimeout $Data.target
        } else {
            $Snapshot = [IO.File]::ReadAllText($env:ALEKTOR_TARGET_FILE) | ConvertFrom-Json
            if ($Snapshot.foregroundSeconds -eq 5) { $Seconds = 5 }
        }
    } catch { Write-AlektorLog 'card snapshot unavailable' $_ }
    try {
        Show-AlektorCard $Data $Seconds
    } catch {
        Write-AlektorLog 'card failed, trying native dialog' $_
        # A final, independent path if WinForms or its C# helper fails.
        try {
            $Shell = New-Object -ComObject WScript.Shell
            $Answer = $Shell.Popup($Data.message, $Seconds, $Data.title, 0x40041)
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
    if ($Data.target.sensor) {
        $Exact = Get-AlektorSensorWindow $Data.target
        if ($Exact -and (Test-AlektorForeground $Exact)) { $Seconds = 5 }
    } elseif ($Window) {
        $Seconds = Get-AlektorTimeout $Data.target $Window
        $Data.target | Add-Member -Force NoteProperty foregroundSeconds $Seconds
        $Data.target | Add-Member -Force NoteProperty pid $Window.Id
        if (Test-AlektorEditor $Window.ProcessName) {
            $Data.target | Add-Member -Force NoteProperty app $Window.ProcessName
        }
        $Data.target | Add-Member -Force NoteProperty started $Window.StartTime.Ticks.ToString()
        [IO.File]::WriteAllText($env:ALEKTOR_TARGET_FILE, ($Data.target | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    }
    Write-AlektorLog "source window found=$([bool]$Window) timeout=$Seconds"
} catch { Write-AlektorLog 'source window snapshot failed' $_ }
try {
    if (!(Test-Path 'HKCU:\Software\Classes\alektor-open')) {
        Write-AlektorLog 'activation handler absent'
        return
    }
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $Xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $Xml.LoadXml((New-AlektorToastXml $Data $Seconds))
    $Toast = [Windows.UI.Notifications.ToastNotification]::new($Xml)
    $Toast.Tag = $Uri.Substring(13,16)
    $Toast.Group = 'Alektor'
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
