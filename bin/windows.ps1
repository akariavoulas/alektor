param([ValidateSet('Install','Remove','Tray','on','off','Open')]$Action, [string]$Node, [ValidateSet('chat','code')]$Channel, [string]$Uri,
    [ValidatePattern('^[0-9a-f]{32}$')][string]$Ready)
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:USERPROFILE '.alektor'
$Cli = Join-Path $Root 'alektor.js'
if ($Action -eq 'Open') {
    # Never steal focus with a console before the foreground-window check.
    if ($Uri -cmatch '^alektor-open:[a-f0-9]{32}$') { & $Node $Cli _open $Uri }
    exit 0
}
. (Join-Path $PSScriptRoot 'delivery.ps1')
. (Join-Path $PSScriptRoot 'tray.ps1')
trap {
    Write-AlektorLog "Windows $Action failed" $_
    exit 1
}
if ($Action -eq 'Tray') { Write-AlektorLog 'tray start 2.6.1' }
$Off = Join-Path $Root 'off'
$Protocol = 'HKCU:\Software\Classes\alektor-open'
$App = 'HKCU:\Software\Classes\AppUserModelId\Alektor.Notify'
$Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Alektor.lnk'
$Menus = [Environment]::GetFolderPath('Programs')
$Shell = New-Object -ComObject WScript.Shell
function New-AlektorShortcut($File, $Mode, $Scope) {
    $Link = $Shell.CreateShortcut($File)
    $Link.TargetPath = Join-Path $PSHOME 'powershell.exe'
    $Link.Arguments = '-STA -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $Root 'windows.ps1') + '" ' + $Mode + ' "' + $Node + '"'
    if ($Scope) { $Link.Arguments += ' ' + $Scope }
    if ($Mode -eq 'Tray') { $Link.WorkingDirectory = $Root }
    $Link.WindowStyle = 7
    $Link.Save()
}
$AppShortcut = Join-Path $Menus 'Alektor.lnk'
function Repair-AlektorShortcut {
    if (!(Test-Path -LiteralPath $AppShortcut -PathType Leaf)) {
        New-AlektorShortcut $AppShortcut 'Tray'
        Write-AlektorLog 'Start menu shortcut created'
    }
    # In the sensor installer this interop is compiled into the helper.
    # No CodeDOM compiler, temporary DLL or PowerShell source path resolution.
    $Helper = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs\Alektor\Alektor.Sensor.exe' }
    if ($Menus -and $AppShortcut -eq (Join-Path $Menus 'Alektor.lnk') -and [IO.File]::Exists($Helper) -and
        [IO.File]::Exists((Join-Path $Root 'sensor-installed'))) {
        try {
            $Repair = Start-Process -FilePath $Helper -ArgumentList '--repair-shortcut' -PassThru
            try {
                if (!$Repair.WaitForExit(8000)) { $Repair.Kill(); throw 'Shortcut verification timeout' }
                if ($Repair.ExitCode -eq 0) {
                    Write-AlektorLog 'System.AppUserModel.ID Alektor.Notify verified'
                    return
                }
                Write-AlektorLog ("shortcut helper failed code=0x" + $Repair.ExitCode.ToString('X8'))
            } finally { $Repair.Dispose() }
        } catch { Write-AlektorLog 'shortcut helper launch failed' $_ }
    }
    # npm-only installs have no helper.
    if (!('AlektorShortcut' -as [type])) {
        $Source = [IO.File]::ReadAllText((Join-Path $Root 'AlektorShortcut.cs'))
        Invoke-AlektorCompiler { Add-Type -TypeDefinition $Source }
    }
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
    Stop-AlektorTray
    # Refresh the main link too. A previous Node path may no longer exist.
    try { New-AlektorShortcut $AppShortcut 'Tray' } catch { Write-AlektorLog 'shortcut refresh failed' $_ }
    Repair-AlektorNotifications
    New-AlektorShortcut $Startup 'Tray'
    foreach ($Mode in 'on','off') {
        New-AlektorShortcut (Join-Path $Menus ('Alektor ' + $Mode.ToUpper() + '.lnk')) $Mode
        foreach ($Switch in $Switches) {
            $File = Join-Path $Menus ("Alektor $Switch " + $Mode.ToUpper() + '.lnk')
            New-AlektorShortcut $File $Mode $Switch.ToLowerInvariant()
        }
    }
    # Launch directly from a stable working directory and require this
    # instance to acknowledge startup before the installer reports success.
    $Token = [Guid]::NewGuid().ToString('N')
    $Signal = [Threading.EventWaitHandle]::new($false, 'ManualReset', "Local\AlektorReady-$Token")
    try {
        $Arguments = '-STA -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' +
            (Join-Path $Root 'windows.ps1') + '" -Action Tray -Node "' + $Node + '" -Ready ' + $Token
        $Started = Start-AlektorTrayProcess (Join-Path $PSHOME 'powershell.exe') $Arguments $Root
        try {
            for ($Attempt = 0; $Attempt -lt 100; $Attempt++) {
                if ($Signal.WaitOne(250)) { Write-AlektorLog 'tray startup confirmed'; break }
                if ($Started.HasExited) { Write-AlektorLog "tray startup exit code=$($Started.ExitCode)"; throw 'Tray exited before startup' }
            }
            if ($Attempt -eq 100) { Write-AlektorLog 'tray startup timeout'; throw 'Tray startup timeout' }
        } finally { $Started.Dispose() }
    } finally { $Signal.Dispose() }
    exit 0
}
if ($Action -eq 'Remove') {
    Remove-Item -LiteralPath $AppShortcut, $Startup, (Join-Path $Menus 'Alektor ON.lnk'), (Join-Path $Menus 'Alektor OFF.lnk') -ErrorAction SilentlyContinue
    foreach ($Switch in $Switches) {
        foreach ($Mode in 'ON','OFF') {
            Remove-Item -LiteralPath (Join-Path $Menus "Alektor $Switch $Mode.lnk") -ErrorAction SilentlyContinue
        }
    }
    Remove-Item $Protocol, $App -Recurse -ErrorAction SilentlyContinue
    exit 0
}
if ($Action -ne 'Tray') {
    if ($Channel) { & $Node $Cli $Action $Channel } else { & $Node $Cli $Action }
    exit $LASTEXITCODE
}

$Mutex = [Threading.Mutex]::new($false, 'Local\AlektorTray')
$NewInstance = Enter-AlektorTray $Mutex
if (-not $NewInstance) { exit 0 }
Repair-AlektorNotifications
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
try { Invoke-AlektorCompiler { Add-Type 'using System; using System.Runtime.InteropServices; public class AlektorIcon { [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h); }' } }
catch { Write-AlektorLog 'tray icon cleanup unavailable' $_ }
function New-AlektorIcon($Color) {
    $Bitmap = New-Object Drawing.Bitmap(32,32)
    $Graphics = [Drawing.Graphics]::FromImage($Bitmap)
    $Graphics.SmoothingMode = 'AntiAlias'
    $Graphics.FillEllipse($Color, 2, 2, 28, 28)
    $Graphics.DrawEllipse([Drawing.Pens]::White, 2, 2, 28, 28)
    $Handle = $Bitmap.GetHicon()
    $Copy = [Drawing.Icon]::FromHandle($Handle).Clone()
    if ('AlektorIcon' -as [type]) { [void][AlektorIcon]::DestroyIcon($Handle) }
    $Graphics.Dispose()
    $Bitmap.Dispose()
    return $Copy
}
$Green = New-AlektorIcon ([Drawing.Brushes]::LimeGreen)
$Grey = New-AlektorIcon ([Drawing.Brushes]::Gray)
$Amber = New-AlektorIcon ([Drawing.Brushes]::Orange)
$Tray = New-Object Windows.Forms.NotifyIcon
$Tray.ContextMenuStrip = New-Object Windows.Forms.ContextMenuStrip
$ChatItem = $Tray.ContextMenuStrip.Items.Add('Claude Chat')
$CodeItem = $Tray.ContextMenuStrip.Items.Add('Code')
function Get-AlektorState($Scope) {
    if ((Test-Path -LiteralPath $Off) -or (Test-Path -LiteralPath (Join-Path $Root "off-$Scope"))) { return 'OFF' }
    return 'ON'
}
# The broker lists in health.json what it should see and does not. Show only
# catalogued names: letters, digits and spaces, at most four of them.
function Read-AlektorHealth {
    if ($script:HealthAt -and [DateTime]::UtcNow -lt $script:HealthAt) { return $script:Health }
    $script:HealthAt = [DateTime]::UtcNow.AddSeconds(5)
    $script:Health = ''
    if (!$script:Broker) { return '' }
    try {
        $File = Join-Path $Root 'health.json'
        if (![IO.File]::Exists($File) -or (New-Object IO.FileInfo $File).Length -gt 16384) { return '' }
        $Data = [IO.File]::ReadAllText($File) | ConvertFrom-Json
        $Names = New-Object Collections.Generic.List[string]
        foreach ($Problem in @($Data.problems)) {
            $Name = [string]$Problem.app
            if ($Problem.kind -cnotmatch '^(hooks|blind|helper)$' -or $Name -cnotmatch '^[A-Za-z0-9 ]{1,40}$') { continue }
            if (!$Names.Contains($Name) -and $Names.Count -lt 4) { $Names.Add($Name) }
        }
        $script:Health = $Names -join ', '
    } catch { $script:Health = '' }
    return $script:Health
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
    # An app that Alektor should see and does not: orange icon and its name.
    $Unseen = Read-AlektorHealth
    if ($Unseen) {
        $HealthState.Text = 'Cannot see / Δεν βλέπει — ' + $Unseen
        if ($ChatItem.Checked -or $CodeItem.Checked) {
            $Tray.Icon = $Amber
            $Text = 'Alektor | Δεν βλέπει: ' + $Unseen
            if ($Text.Length -gt 60) { $Text = $Text.Substring(0, 59) + '…' }
            $Tray.Text = $Text
        }
    } else { $HealthState.Text = 'Health / Υγεία — OK' }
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
$HealthState = $Tray.ContextMenuStrip.Items.Add('Health / Υγεία — ...')
$HealthState.Enabled = $false
$script:Broker = $null
$script:RestartAt = [DateTime]::MinValue
$script:StartFailures = 0
$SensorItem.Add_Click({ Show-AlektorSensor })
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
    if (![IO.File]::Exists((Join-Path $Root 'desktop-installed'))) {
        Write-AlektorLog 'tray stop requested'
        [Windows.Forms.Application]::Exit()
        return
    }
    Update-AlektorSensor
    if ($script:StartupSignal) { Confirm-AlektorStartup }
    if ($script:ShowBy -and [DateTime]::UtcNow -gt $script:ShowBy) {
        Write-AlektorLog 'sensor diagnostics timeout'
        if ($script:CanShow) { Set-AlektorSensorState 'Diagnostics timed out / Ο έλεγχος δεν απαντά' }
        Show-AlektorSensorFailure
    }
    try { Start-AlektorCheck } catch { Write-AlektorLog 'tray agent check failed' $_ }
    Update-AlektorTray
})
try {
    Update-AlektorSensor
    Update-AlektorTray
    $Tray.Visible = $true
    $Timer.Start()
    Write-AlektorLog 'tray ready'
    if ($Ready) {
        $script:StartupSignal = [Threading.EventWaitHandle]::OpenExisting("Local\AlektorReady-$Ready")
        $script:StartupDeadline = [DateTime]::UtcNow.AddSeconds(10)
    }
    [Windows.Forms.Application]::Run()
} finally {
    $Timer.Stop()
    if ($script:StartupSignal) { $script:StartupSignal.Dispose() }
    Stop-AlektorBroker
    $Timer.Dispose()
    $Tray.Dispose()
    $Green.Dispose()
    $Grey.Dispose()
    $Amber.Dispose()
    Write-AlektorLog 'tray stopped'
    $Mutex.ReleaseMutex()
    $Mutex.Dispose()
}
