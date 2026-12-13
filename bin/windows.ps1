param([ValidateSet('Install','Remove','Tray','on','off','Open')]$Action, [string]$Node, [ValidateSet('chat','code')]$Channel, [string]$Uri)
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:USERPROFILE '.alektor'
$Cli = Join-Path $Root 'alektor.js'
if ($Action -eq 'Open') {
    # Never steal focus with a console before the foreground-window check.
    if ($Uri -cmatch '^alektor-open:[a-f0-9]{32}$') { & $Node $Cli _open $Uri }
    exit 0
}
. (Join-Path $PSScriptRoot 'delivery.ps1')
$Off = Join-Path $Root 'off'
$Protocol = 'HKCU:\Software\Classes\alektor-open'
$App = 'HKCU:\Software\Classes\AppUserModelId\Alektor.Notify'
$Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Alektor.lnk'
$Menus = [Environment]::GetFolderPath('Programs')
$Shell = New-Object -ComObject WScript.Shell
function New-AlektorShortcut($File, $Mode, $Scope) {
    $Link = $Shell.CreateShortcut($File)
    $Link.TargetPath = Join-Path $PSHOME 'powershell.exe'
    $Link.Arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $Root 'windows.ps1') + '" ' + $Mode + ' "' + $Node + '"'
    if ($Scope) { $Link.Arguments += ' ' + $Scope }
    $Link.WindowStyle = 7
    $Link.Save()
}
$AppShortcut = Join-Path $Menus 'Alektor.lnk'
function Repair-AlektorShortcut {
    if (!(Test-Path -LiteralPath $AppShortcut -PathType Leaf)) {
        New-AlektorShortcut $AppShortcut 'Tray'
        Write-AlektorLog 'Start menu shortcut created'
    }
    if (!('AlektorShortcut' -as [type])) { Add-Type -Path (Join-Path $Root 'AlektorShortcut.cs') }
    if (![AlektorShortcut]::Check($AppShortcut, $true)) { throw 'AppUserModelID verification failed' }
    Write-AlektorLog 'System.AppUserModel.ID Alektor.Notify verified'
}
function Repair-AlektorNotifications {
    try {
        New-Item -Path $Protocol -Force | Out-Null
        Set-Item $Protocol -Value 'URL:Alektor'
        New-ItemProperty $Protocol -Name 'URL Protocol' -Value '' -Force | Out-Null
        New-Item "$Protocol\shell\open\command" -Force | Out-Null
        $Handler = '"' + (Join-Path $PSHOME 'powershell.exe') + '" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'
        $Handler += (Join-Path $Root 'windows.ps1') + '" -Action Open -Node "' + $Node + '" -Uri "%1"'
        Set-Item "$Protocol\shell\open\command" -Value $Handler
        New-Item $App -Force | Out-Null
        New-ItemProperty $App -Name 'DisplayName' -Value 'Alektor' -Force | Out-Null
        New-ItemProperty $App -Name 'ShowInSettings' -PropertyType DWord -Value 1 -Force | Out-Null
        Write-AlektorLog 'toast registry and activation handler ready'
    } catch { Write-AlektorLog 'toast registry failed' $_ }
    try { Repair-AlektorShortcut }
    catch {
        # The card remains usable if local policy prevents shell registration.
        Write-AlektorLog 'shortcut registration failed' $_
    }
}
$Switches = @('Chat','Code')
if ($Action -eq 'Install') {
    # Give the v2 tray a chance to exit and release its single-instance mutex.
    $Marker = Join-Path $Root 'desktop-installed'
    try {
        $Existing = [Threading.Mutex]::OpenExisting('Local\AlektorTray')
        Remove-Item $Marker -ErrorAction SilentlyContinue
        try {
            if ($Existing.WaitOne(5000)) { $Existing.ReleaseMutex() }
        } catch [Threading.AbandonedMutexException] {
            $Existing.ReleaseMutex()
        } finally {
            $Existing.Dispose()
            New-Item $Marker -ItemType File -Force | Out-Null
        }
    } catch [Threading.WaitHandleCannotBeOpenedException] {}

    Repair-AlektorNotifications
    New-AlektorShortcut $Startup 'Tray'
    foreach ($Mode in 'on','off') {
        New-AlektorShortcut (Join-Path $Menus ('Alektor ' + $Mode.ToUpper() + '.lnk')) $Mode
        foreach ($Switch in $Switches) {
            $File = Join-Path $Menus ("Alektor $Switch " + $Mode.ToUpper() + '.lnk')
            New-AlektorShortcut $File $Mode $Switch.ToLowerInvariant()
        }
    }
    Start-Process $Startup
    exit 0
}
if ($Action -eq 'Remove') {
    Remove-Item $AppShortcut, $Startup, (Join-Path $Menus 'Alektor ON.lnk'), (Join-Path $Menus 'Alektor OFF.lnk') -ErrorAction SilentlyContinue
    foreach ($Switch in $Switches) {
        foreach ($Mode in 'ON','OFF') {
            Remove-Item (Join-Path $Menus "Alektor $Switch $Mode.lnk") -ErrorAction SilentlyContinue
        }
    }
    Remove-Item $Protocol, $App -Recurse -ErrorAction SilentlyContinue
    exit 0
}
if ($Action -ne 'Tray') {
    if ($Channel) { & $Node $Cli $Action $Channel } else { & $Node $Cli $Action }
    exit $LASTEXITCODE
}

$NewInstance = $false
$Mutex = New-Object Threading.Mutex($true, 'Local\AlektorTray', [ref]$NewInstance)
if (-not $NewInstance) { exit 0 }
Repair-AlektorNotifications
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public class AlektorIcon { [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h); }'
function New-AlektorIcon($Color) {
    $Bitmap = New-Object Drawing.Bitmap(32,32)
    $Graphics = [Drawing.Graphics]::FromImage($Bitmap)
    $Graphics.SmoothingMode = 'AntiAlias'
    $Graphics.FillEllipse($Color, 2, 2, 28, 28)
    $Graphics.DrawEllipse([Drawing.Pens]::White, 2, 2, 28, 28)
    $Handle = $Bitmap.GetHicon()
    $Copy = [Drawing.Icon]::FromHandle($Handle).Clone()
    [AlektorIcon]::DestroyIcon($Handle) | Out-Null
    $Graphics.Dispose()
    $Bitmap.Dispose()
    return $Copy
}
$Green = New-AlektorIcon ([Drawing.Brushes]::LimeGreen)
$Grey = New-AlektorIcon ([Drawing.Brushes]::Gray)
$Tray = New-Object Windows.Forms.NotifyIcon
$Tray.ContextMenuStrip = New-Object Windows.Forms.ContextMenuStrip
$ChatItem = $Tray.ContextMenuStrip.Items.Add('Claude Chat')
$CodeItem = $Tray.ContextMenuStrip.Items.Add('Code')
function Get-AlektorState($Scope) {
    if ((Test-Path $Off) -or (Test-Path (Join-Path $Root "off-$Scope"))) { return 'OFF' }
    return 'ON'
}
function Update-AlektorTray {
    $Chat = Get-AlektorState 'chat'
    $Code = Get-AlektorState 'code'
    $ChatItem.Checked = $Chat -eq 'ON'
    $CodeItem.Checked = $Code -eq 'ON'
    $ChatItem.Text = "Claude Chat  [$Chat]"
    $CodeItem.Text = "Code  [$Code]"
    $Tray.Text = "Alektor | Chat $Chat | Code $Code"
    if ($ChatItem.Checked -or $CodeItem.Checked) { $Tray.Icon = $Green }
    else { $Tray.Icon = $Grey }
}
function Switch-AlektorChannel($Scope) {
    if ((Get-AlektorState $Scope) -eq 'ON') { & $Node $Cli off $Scope }
    else { & $Node $Cli on $Scope }
    Update-AlektorTray
}
$ChatItem.Add_Click({ Switch-AlektorChannel 'chat' })
$CodeItem.Add_Click({ Switch-AlektorChannel 'code' })
$SensorItem = $Tray.ContextMenuStrip.Items.Add('Sensor Diagnostics / Έλεγχος αισθητήρα')
$SensorState = $Tray.ContextMenuStrip.Items.Add('Sensor / Αισθητήρας — ...')
$SensorState.Enabled = $false
$script:Broker = $null
$script:RestartAt = [DateTime]::MinValue
function Update-AlektorSensor {
    if (!$script:Broker -or $script:Broker.HasExited) {
        $SensorState.Text = 'Sensor offline / Εκτός σύνδεσης'
        if ([DateTime]::UtcNow -lt $script:RestartAt) { return }
        $script:RestartAt = [DateTime]::UtcNow.AddSeconds(5)
        if (!(Test-Path (Join-Path $env:LOCALAPPDATA 'Programs\Alektor\Alektor.Sensor.exe'))) { return }
        if ($script:Broker) { $script:Broker.Dispose() }
        $Info = New-Object Diagnostics.ProcessStartInfo
        $Info.FileName = $Node
        $Info.Arguments = '"' + (Join-Path $Root 'sensor.js') + '"'
        $Info.UseShellExecute = $false
        $Info.RedirectStandardInput = $true
        $Info.RedirectStandardOutput = $true
        $Info.CreateNoWindow = $true
        $script:Broker = [Diagnostics.Process]::Start($Info)
        $script:Line = $script:Broker.StandardOutput.ReadLineAsync()
    }
    if ($script:Line.IsCompleted -and !$script:Broker.HasExited) {
        $SensorState.Text = switch ($script:Line.Result) {
            'receiving'   { 'Live event received / Ελήφθη ειδοποίηση' }
            'listening'   { 'Notifications active / Ειδοποιήσεις ενεργές' }
            'Allowed'     { 'Idle / Σε αδράνεια' }
            'Denied'      { 'UIA only — access denied / Άρνηση πρόσβασης' }
            'identity'    { 'UIA only — no identity / Χωρίς ταυτότητα' }
            'Unspecified' { 'UIA only — pending / Αναμονή άδειας' }
            'error'       { 'UIA only — listener error / Σφάλμα ειδοποιήσεων' }
            default       { 'Sensor offline / Εκτός σύνδεσης' }
        }
        $script:Line = $script:Broker.StandardOutput.ReadLineAsync()
    }
}
$SensorItem.Add_Click({
    try {
        Update-AlektorSensor
        if ($script:Broker -and !$script:Broker.HasExited) { $script:Broker.StandardInput.WriteLine('show') }
    } catch { $SensorState.Text = 'Sensor offline / Εκτός σύνδεσης' }
})
$Tray.ContextMenuStrip.Items.Add('Repair Claude Chat').Add_Click({
    & $Node $Cli setup chat | Out-Null
})
$Tray.ContextMenuStrip.Items.Add('Test').Add_Click({ Start-Process $Node -ArgumentList ('"' + $Cli + '" test') -WindowStyle Hidden })
$Tray.ContextMenuStrip.Items.Add('Settings').Add_Click({ Start-Process notepad.exe -ArgumentList ('"' + (Join-Path $Root 'config.json') + '"') })
$Tray.ContextMenuStrip.Items.Add('Exit').Add_Click({ [Windows.Forms.Application]::Exit() })
# The Startup shortcut runs this at every sign-in. Keep checks off the UI
# thread. No prompts, no app restarts, and at most one worker at a time.
$script:NextCheck = [DateTime]::UtcNow.AddSeconds(30)
$script:Worker = $null
function Start-AlektorCheck {
    if ([DateTime]::UtcNow -lt $script:NextCheck) { return }
    $script:NextCheck = [DateTime]::UtcNow.AddMinutes(5)
    if ($script:Worker -and !$script:Worker.HasExited) { return }
    if ($script:Worker) { $script:Worker.Dispose() }
    $script:Worker = Start-Process $Node -ArgumentList ('"' + $Cli + '" _recheck') -WindowStyle Hidden -PassThru
}
$Timer = New-Object Windows.Forms.Timer
$Timer.Interval = 1000
$Timer.Add_Tick({
    if (-not (Test-Path (Join-Path $Root 'desktop-installed'))) { [Windows.Forms.Application]::Exit(); return }
    Start-AlektorCheck
    try { Update-AlektorSensor } catch { $SensorState.Text = 'Sensor offline / Εκτός σύνδεσης' }
    Update-AlektorTray
})
Update-AlektorTray
$Tray.Visible = $true
$Timer.Start()
try { [Windows.Forms.Application]::Run() }
finally {
    if ($script:Broker) {
        try {
            $script:Broker.StandardInput.Close()
            [void]$script:Broker.WaitForExit(3000)
        } catch {}
        $script:Broker.Dispose()
    }
    $Timer.Dispose()
    $Tray.Dispose()
    $Green.Dispose()
    $Grey.Dispose()
    $Mutex.Dispose()
}
