# Only step names, exception types and codes. Never log notification text,
# URLs, command arguments, configuration contents or the activation token.
function Write-AlektorLog([string]$Step, $Failure) {
    if ($env:ALEKTOR_DELIVERY_ID -eq 'sensor') { return }
    $Id = $env:ALEKTOR_DELIVERY_ID
    if ($Id -notmatch '^[a-f0-9]{10}$') { $Id = '-' }
    $Entry = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ') + " [$Id] $Step"
    if ($Failure) {
        $Cause = $Failure.Exception.GetBaseException()
        $Entry += ' error=' + $Cause.GetType().Name + ' HRESULT=0x' + $Cause.HResult.ToString('X8') + ' line=' + $Failure.InvocationInfo.ScriptLineNumber
    }
    for ($i = 0; $i -lt 3; $i++) {
        try {
            [IO.File]::AppendAllText((Join-Path $env:USERPROFILE '.alektor\alektor.log'), $Entry + [Environment]::NewLine, (New-Object Text.UTF8Encoding($false)))
            return
        } catch { Start-Sleep -Milliseconds 10 }
    }
}
