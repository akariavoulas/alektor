# Isolated user profile, real PowerShell -> Node streams and mutex. No shell changes.
param([string]$Node, [string]$Bin)
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:USERPROFILE '.alektor'
. (Join-Path $Bin 'delivery.ps1')
. (Join-Path $Bin 'tray.ps1')
# Use a harmless child to check the installer's real tray launch path.
$Probe = Start-AlektorTrayProcess $Node '-e "require(''fs'').accessSync(''desktop-installed'')"' $Root
try {
    if (!$Probe.WaitForExit(5000) -or $Probe.ExitCode -ne 0) {
        throw 'Tray working directory was not preserved'
    }
} finally { $Probe.Dispose() }
$SensorState = @{ Text = '' }
$script:Broker = $null
$script:RestartAt = [DateTime]::MinValue
$script:StartFailures = 0
$Pipe = Join-Path $Root 'sensor-pipe'
$Log = Join-Path $Root 'alektor.log'
function Wait-State($Pattern) {
    $Deadline = [DateTime]::UtcNow.AddSeconds(10)
    do {
        Update-AlektorSensor
        if ($SensorState.Text -match $Pattern) { return }
        Start-Sleep -Milliseconds 50
    } while ([DateTime]::UtcNow -lt $Deadline)
    throw "Timeout waiting for $Pattern, got $($SensorState.Text)"
}

# An open but unowned mutex must never cause the new tray to exit.
$Name = 'AlektorTest-' + [Guid]::NewGuid().ToString('N')
$Other = [Threading.Mutex]::new($false, $Name)
$Lock = [Threading.Mutex]::new($false, $Name)
try {
    if (!(Enter-AlektorTray $Lock)) { throw 'Existing handle mistaken for running tray' }
    $Lock.ReleaseMutex()
    Stop-AlektorTray $Name
    if (![IO.File]::Exists((Join-Path $Root 'desktop-installed'))) { throw 'Marker lost' }
} finally { $Lock.Dispose(); $Other.Dispose() }

# Simulate a 2.5.1 tray in another process. It waits for the marker to
# disappear and disposes its handle on exit without explicitly releasing it.
Stop-AlektorTray $Name
$ChildInfo = New-Object Diagnostics.ProcessStartInfo
$ChildInfo.FileName = (Get-Process -Id $PID).Path
$ChildInfo.UseShellExecute = $false
$ChildInfo.CreateNoWindow = $true
$ChildInfo.RedirectStandardOutput = $true
$Legacy = @'
$Marker = Join-Path $env:USERPROFILE '.alektor\desktop-installed'
$Lock = [Threading.Mutex]::new($true, $env:ALEKTOR_TEST_MUTEX)
[Console]::WriteLine('owned')
$Limit = [DateTime]::UtcNow.AddSeconds(12)
while ([IO.File]::Exists($Marker) -and [DateTime]::UtcNow -lt $Limit) { Start-Sleep -Milliseconds 50 }
$Lock.Dispose()
'@
$ChildInfo.EnvironmentVariables['ALEKTOR_TEST_MUTEX'] = $Name
$ChildInfo.Arguments = '-NoProfile -NonInteractive -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Legacy))
$OldTray = [Diagnostics.Process]::Start($ChildInfo)
try {
    if ($OldTray.StandardOutput.ReadLine() -ne 'owned') { throw 'Legacy tray not running' }
    $Contender = [Threading.Mutex]::new($false, $Name)
    if (Enter-AlektorTray $Contender) { throw 'Second tray admitted' }
    Stop-AlektorTray $Name 5000
    if (!$OldTray.WaitForExit(3000)) { throw 'Old tray survived' }
    if (![IO.File]::Exists((Join-Path $Root 'desktop-installed'))) { throw 'Upgrade lost marker' }
} finally {
    if (!$OldTray.HasExited) { $OldTray.Kill() }
    $OldTray.Dispose()
}

try {
    # Exercise the launch catch with a harmless, invalid executable. The path
    # must not escape via exception text or child stderr.
    $ActualNode = $Node
    $Node = Join-Path $Root 'private-invalid.exe'
    [IO.File]::WriteAllText($Node, '')
    Update-AlektorSensor
    if ($SensorState.Text -notmatch 'broker launch 0x' -or $script:Broker) { throw 'Launch failure swallowed' }
    $Node = $ActualNode
    $script:RestartAt = [DateTime]::MinValue
    # No helper executable. The broker must still run and report the exact failure.
    Wait-State 'Helper launch failed.*ENOENT'
    if (![IO.File]::Exists($Pipe)) { throw 'No pipe' }
    if ($script:CanShow) { throw 'Missing helper reported available' }
    $script:Dialog = ''
    function Show-AlektorSensorFailure { $script:Dialog = $SensorState.Text }
    $script:StartupSignal = [Threading.ManualResetEvent]::new($false)
    $script:StartupDeadline = [DateTime]::UtcNow.AddSeconds(10)
    Confirm-AlektorStartup
    if (!$script:StartupSignal) { throw 'Reported ready without a helper' }
    $script:StartupDeadline = [DateTime]::MinValue
    Confirm-AlektorStartup
    if ($script:StartupSignal -or $script:Dialog -notmatch 'ENOENT') { throw 'Silent startup failure' }
    $script:Dialog = ''
    Show-AlektorSensor
    if ($script:Dialog -notmatch 'ENOENT') { throw 'Diagnostics did not report the launch failure' }
    $script:Broker.Kill()
    [void]$script:Broker.WaitForExit(3000)
    Wait-State 'broker exit code='
    Wait-State 'Helper launch failed.*ENOENT'
    if ($script:Broker.HasExited) { throw 'Broker failed to restart' }
    $script:LastReply = [DateTime]::UtcNow.AddSeconds(-60)
    Wait-State 'broker heartbeat timeout'
    if ($script:Broker) { throw 'Hung broker not stopped' }
    if ([IO.File]::Exists($Pipe)) { throw 'Stale endpoint after tray shutdown' }

    [IO.File]::Move((Join-Path $Root 'sensor.js'), (Join-Path $Root 'actual-sensor.js'))
    [IO.File]::Move((Join-Path $Root 'test-broker.js'), (Join-Path $Root 'sensor.js'))
    $script:RestartAt = [DateTime]::MinValue
    Wait-State 'Listening'
    if (!$script:PipeReady -or !$script:CanShow) { throw 'Readiness never reached' }
    $script:Dialog = ''
    $script:StartupSignal = [Threading.ManualResetEvent]::new($false)
    $script:StartupDeadline = [DateTime]::UtcNow.AddSeconds(10)
    Confirm-AlektorStartup
    if ($script:StartupSignal -or $script:Dialog) { throw 'Healthy startup not acknowledged' }
    # Check first open and reopen on the same live broker, using the tray's deadline.
    foreach ($Round in 1,2) {
        Show-AlektorSensor
        if (!$script:ShowBy -or $script:Dialog) { throw 'Missing diagnostics request' }
        while ($script:ShowBy -and [DateTime]::UtcNow -lt $script:ShowBy) {
            Start-Sleep -Milliseconds 50
            Update-AlektorSensor
        }
        if ($script:ShowBy) {
            $Entries = [IO.File]::ReadAllText($Log)
            if ([regex]::Matches($Entries, 'sensor diagnostics requested').Count -lt $Round) {
                throw "Broker did not receive diagnostics request $Round"
            }
            if ([regex]::Matches($Entries, 'sensor diagnostics shown').Count -lt $Round) {
                throw "Helper did not acknowledge diagnostics request $Round"
            }
            throw "Tray did not receive diagnostics acknowledgment $Round"
        }
    }
    Stop-AlektorBroker
    if ([IO.File]::Exists($Pipe)) { throw 'Broker failed to remove endpoint' }
    $script:RestartAt = [DateTime]::MinValue
    [IO.File]::Delete((Join-Path $Root 'sensor.js'))
    Update-AlektorSensor
    if ($SensorState.Text -notmatch 'sensor.js missing') { throw 'Missing script undiagnosed' }
    $script:RestartAt = [DateTime]::MinValue
    [IO.File]::WriteAllText((Join-Path $Root 'sensor.js'), 'console.error("private-stderr"); process.exit(19)')
    Wait-State 'broker exit code=19'
    Read-AlektorSensorState 'listening'
    if (!$script:CanShow) { throw 'Live helper not available' }
    Read-AlektorSensorState 'error 0x80070005'
    if ($SensorState.Text -notmatch '0x80070005') { throw 'No HRESULT' }
    Read-AlektorSensorState 'fallback subscribe 0x800706BE'
    if ($SensorState.Text -notmatch 'subscribe 0x800706BE' -or !$script:CanShow) { throw 'Subscription failure not diagnosed' }
    Read-AlektorSensorState 'polling'
    if ($SensorState.Text -notmatch 'Checking recent') { throw 'Missing poll state' }
    Read-AlektorSensorState 'polled'
    if ($SensorState.Text -notmatch 'New notification') { throw 'Missing poll evidence' }
    Read-AlektorSensorState 'paused snapshot 0x803E0105'
    if ($SensorState.Text -notmatch 'snapshot 0x803E0105' -or !$script:CanShow) { throw 'Missing fallback diagnostics' }
    Read-AlektorSensorState 'private-stdout'
    if ($SensorState.Text -match 'private') { throw 'Reflected stdout' }
    $Entries = [IO.File]::ReadAllText($Log)
    foreach ($Expected in 'tray handover complete', 'tray broker launched', 'sensor broker started',
        'sensor pipe ready', 'sensor helper start failed ENOENT', 'sensor helper ready',
        'sensor permission Allowed', 'sensor listener listening', 'sensor helper exit code=0', 'tray broker exit code=19', 'sensor tray pipe closed') {
        if (!$Entries.Contains($Expected)) { throw "Missing $Expected" }
    }
    if ($Entries -match 'private|sensor-pipe|[0-9a-f]{32}') { throw 'Private data in log' }
} finally { Stop-AlektorBroker }
'tray supervision passed'
