# Loaded by the tray and the installer. The 2.5.1 tray already watches this marker.
function Stop-AlektorTray([string]$Name = 'Local\AlektorTray', [int]$Timeout = 15000) {
    $Marker = Join-Path $env:USERPROFILE '.alektor\desktop-installed'
    try { $Existing = [Threading.Mutex]::OpenExisting($Name) }
    catch [Threading.WaitHandleCannotBeOpenedException] { return }
    $Restore = $false
    try {
        Write-AlektorLog 'tray handover requested'
        if ([IO.File]::Exists($Marker)) {
            [IO.File]::Delete($Marker)
            $Restore = $true
        }
        try { $Owned = $Existing.WaitOne($Timeout) }
        catch [Threading.AbandonedMutexException] { $Owned = $true }
        if (!$Owned) {
            Write-AlektorLog 'tray handover timeout'
            throw 'The previous Alektor tray did not stop. See alektor.log.'
        }
        $Existing.ReleaseMutex()
        Write-AlektorLog 'tray handover complete'
    } finally {
        $Existing.Dispose()
        if ($Restore) { [IO.File]::WriteAllText($Marker, '') }
    }
}

# Start-Process -WorkingDirectory expands brackets as wildcards in profile names.
function Start-AlektorTrayProcess([string]$Executable, [string]$Arguments, [string]$Directory) {
    $Info = New-Object Diagnostics.ProcessStartInfo
    $Info.FileName = $Executable
    $Info.Arguments = $Arguments
    $Info.WorkingDirectory = $Directory
    $Info.UseShellExecute = $false
    $Info.CreateNoWindow = $true
    return [Diagnostics.Process]::Start($Info)
}

function Enter-AlektorTray($Lock) {
    # A previous process may have released ownership but still hold a handle.
    # The existence of the named object alone says nothing about ownership.
    try { $Owned = $Lock.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $Owned = $true }
    if (!$Owned) {
        Write-AlektorLog 'tray already running'
        $Lock.Dispose()
    }
    return $Owned
}

function Set-AlektorSensorState([string]$Text, [bool]$CanShow = $false) {
    $script:CanShow = $CanShow
    $SensorState.Text = 'Sensor / Αισθητήρας — ' + $Text
}

function Read-AlektorSensorState([string]$Line) {
    # Never echo arbitrary child output to the UI or the log.
    switch -CaseSensitive -Regex ($Line) {
        '^pipe-ready$' { $script:PipeReady = $true; return }
        '^shown$' { $script:ShowBy = $null; return }
        '^receiving$' { Set-AlektorSensorState 'Live event received / Ελήφθη ειδοποίηση' $true }
        '^listening$' { Set-AlektorSensorState 'Listening / Ενεργή σύνδεση' $true }
        '^idle$' { Set-AlektorSensorState 'Idle / Σε αδράνεια' $true }
        '^polling$' { Set-AlektorSensorState 'Checking recent notifications / Περιοδικός έλεγχος' $true }
        '^polled$' { Set-AlektorSensorState 'New notification found / Βρέθηκε νέα ειδοποίηση' $true }
        '^fallback( (current|access|subscribe|read|snapshot) 0x[A-F0-9]{8})?$' {
            Set-AlektorSensorState ("UIA active, retry pending / Αναμονή" + $Matches[1]) $true
        }
        '^paused( (current|access|subscribe|read|snapshot) 0x[A-F0-9]{8})?$' {
            Set-AlektorSensorState ("UIA only, listener paused / Παύση ειδοποιήσεων" + $Matches[1]) $true
        }
        '^Allowed$' { Set-AlektorSensorState 'Allowed, idle / Άδεια, σε αδράνεια' $true }
        '^Denied$' { Set-AlektorSensorState 'UIA only — access denied / Άρνηση πρόσβασης' $true }
        '^identity$' { Set-AlektorSensorState 'UIA only — no identity / Χωρίς ταυτότητα' $true }
        '^Unspecified$' { Set-AlektorSensorState 'UIA only — pending / Αναμονή άδειας' $true }
        '^error( 0x[A-F0-9]{8})?$' { Set-AlektorSensorState ("Listener error / Σφάλμα ειδοποιήσεων" + $Matches[1]) $true }
        '^pipe-error ([A-Z_]{1,20}|unknown)$' { $script:PipeReady = $false; Set-AlektorSensorState ("Pipe error / Σφάλμα σύνδεσης " + $Matches[1]) $true }
        '^uia-error (0x[A-F0-9]{8})$' { Set-AlektorSensorState ("UIA error / Σφάλμα ελέγχου παραθύρων " + $Matches[1]) }
        '^helper-starting$' { Set-AlektorSensorState 'Starting helper / Εκκίνηση βοηθού' }
        '^helper-start ([A-Z_]{1,20}|unknown)$' { Set-AlektorSensorState ("Helper launch failed / Αποτυχία εκκίνησης βοηθού " + $Matches[1]) }
        '^helper-exit (-?\d{1,10}|terminated)$' { Set-AlektorSensorState ("Helper exited / Έξοδος βοηθού " + $Matches[1]) }
        '^helper-timeout$' { Set-AlektorSensorState 'Helper timed out / Ο βοηθός δεν απαντά' }
        '^helper-input$' { Set-AlektorSensorState 'Helper input closed / Έκλεισε η είσοδος του βοηθού' }
        default { return }
    }
    $script:LastReply = [DateTime]::UtcNow
    if ($script:CanShow) { $script:StartFailures = 0 }
}

function Stop-AlektorBroker {
    $Child = $script:Broker
    $script:Broker = $null
    $script:Line = $null
    $script:PipeReady = $false
    if (!$Child) { return }
    try {
        if (!$Child.HasExited) {
            try { $Child.StandardInput.Close() } catch { Write-AlektorLog 'broker input close failed' $_ }
            if (!$Child.WaitForExit(3000)) {
                Write-AlektorLog 'sensor broker shutdown timeout'
                $Child.Kill()
                [void]$Child.WaitForExit(1500)
            }
        }
        Write-AlektorLog "tray broker exit code=$($Child.ExitCode)"
    } catch { Write-AlektorLog 'tray broker shutdown failed' $_ }
    finally { $Child.Dispose() }
}

function Set-AlektorBrokerFailure([string]$Reason, $Failure) {
    if ($Failure) {
        $Cause = $Failure.Exception.GetBaseException()
        $Reason += ' 0x' + $Cause.HResult.ToString('X8')
        if ($Cause -is [ComponentModel.Win32Exception]) { $Reason += ' Win32=' + $Cause.NativeErrorCode }
    }
    if ($script:LastFailure -ne $Reason) { Write-AlektorLog "sensor $Reason" $Failure }
    $script:LastFailure = $Reason
    Set-AlektorSensorState ("Retrying / Νέα προσπάθεια — " + $Reason)
    $script:RestartAt = [DateTime]::UtcNow.AddSeconds([Math]::Min(30.0, [Math]::Pow(2, $script:StartFailures)))
    $script:StartFailures = [Math]::Min(5, (1 + $script:StartFailures))
}

function Update-AlektorSensor {
    $Stage = 'broker check'
    try {
        if ($script:Broker -and $script:Broker.HasExited) {
            $Code = $script:Broker.ExitCode
            Stop-AlektorBroker
            Set-AlektorBrokerFailure "broker exit code=$Code"
            return
        }
        if (!$script:Broker) {
            if ([DateTime]::UtcNow -lt $script:RestartAt) { return }
            if (![IO.File]::Exists((Join-Path $Root 'sensor-installed'))) {
                Set-AlektorSensorState 'Not installed / Δεν έχει εγκατασταθεί'
                return
            }
            $ScriptFile = Join-Path $Root 'sensor.js'
            if (![IO.File]::Exists($ScriptFile)) { Set-AlektorBrokerFailure 'sensor.js missing'; return }
            if (!$Node -or ![IO.File]::Exists($Node)) {
                $Runtime = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
                if (!$Runtime) { Set-AlektorBrokerFailure 'node.exe missing'; return }
                $script:Node = $Runtime.Source
            }
            # The broker owns helper discovery and retry. A missing helper must
            # never prevent the pipe, hook correlation or diagnostics starting.
            $Stage = 'broker launch'
            $Info = New-Object System.Diagnostics.ProcessStartInfo
            $Info.FileName = $Node
            $Info.WorkingDirectory = $Root
            $Info.Arguments = '"' + $ScriptFile + '"'
            $Info.UseShellExecute = $false
            $Info.RedirectStandardInput = $true
            $Info.RedirectStandardOutput = $true
            $Info.RedirectStandardError = $true
            $Info.CreateNoWindow = $true
            $script:Broker = [Diagnostics.Process]::Start($Info)
            $Stage = 'broker streams'
            # Stderr may contain paths or payloads. Drain without recording it.
            $script:Drain = $script:Broker.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
            $script:Broker.StandardInput.AutoFlush = $true
            $script:Line = $script:Broker.StandardOutput.ReadLineAsync()
            $script:LastReply = [DateTime]::UtcNow
            $script:LastFailure = $null
            Write-AlektorLog 'tray broker launched'
            Set-AlektorSensorState 'Starting broker / Εκκίνηση σύνδεσης'
        }
        $Stage = 'broker status'
        for ($i = 0; $i -lt 16 -and $script:Line.IsCompleted; $i++) {
            $Reply = $script:Line.Result
            if ($null -eq $Reply) {
                [void]$script:Broker.WaitForExit(100)
                $Reason = if ($script:Broker.HasExited) { "broker exit code=$($script:Broker.ExitCode)" } else { 'broker output closed' }
                Stop-AlektorBroker
                Set-AlektorBrokerFailure $Reason
                return
            }
            Read-AlektorSensorState $Reply
            $script:Line = $script:Broker.StandardOutput.ReadLineAsync()
        }
        if ([DateTime]::UtcNow -gt $script:LastReply.AddSeconds(25)) {
            Stop-AlektorBroker
            Set-AlektorBrokerFailure 'broker heartbeat timeout'
        }
    } catch {
        $Failure = $_
        Stop-AlektorBroker
        Set-AlektorBrokerFailure $Stage $Failure
    }
}

function Confirm-AlektorStartup {
    $Expected = [IO.File]::Exists((Join-Path $Root 'sensor-installed'))
    $Healthy = $script:PipeReady -and $script:CanShow
    if ($Expected -and !$Healthy -and [DateTime]::UtcNow -lt $script:StartupDeadline) { return }
    # Keep the tray and its diagnostics usable even when the sensor failed.
    [void]$script:StartupSignal.Set()
    $script:StartupSignal.Dispose()
    $script:StartupSignal = $null
    if ($Expected -and !$Healthy) {
        Write-AlektorLog 'tray startup sensor not ready'
        Show-AlektorSensorFailure
    }
}

function Show-AlektorSensorFailure {
    $script:ShowBy = $null
    [void][Windows.Forms.MessageBox]::Show($SensorState.Text + "`n`nSee / Δείτε  %USERPROFILE%\.alektor\alektor.log",
        'Alektor — Sensor Diagnostics / Έλεγχος αισθητήρα')
}

function Show-AlektorSensor {
    Update-AlektorSensor
    if ($script:CanShow -and $script:Broker) {
        try {
            $script:Broker.StandardInput.WriteLine('show')
            $script:ShowBy = [DateTime]::UtcNow.AddSeconds(5)
            return
        } catch {
            $Failure = $_
            Stop-AlektorBroker
            Set-AlektorBrokerFailure 'broker input' $Failure
        }
    }
    Show-AlektorSensorFailure
}
