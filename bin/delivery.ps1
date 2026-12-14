# Only step names, exception types and codes. Never log notification text,
# URLs, command arguments, configuration contents or the activation token.
function Write-AlektorLog([string]$Step, $Failure) {
    $Id = $env:ALEKTOR_DELIVERY_ID
    if ($Id -eq 'sensor' -and $Step -notmatch '^(Windows worker (Card|Focus) (started|failed)|card (visible and topmost timeout=[05]|clicked|dismissed|failed, trying native dialog|activation failed|snapshot unavailable)|native dialog (closed|failed)|foreground card expired|source window focus=(active|raised|denied)|source tab (selected|unavailable))$') { return }
    if ($Id -notmatch '^(sensor|[a-f0-9]{10})$') { $Id = '-' }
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
# csc.exe looks for System.dll and the other references in the current
# directory first. An installer or project folder can hold a foreign file of
# that name (NSIS unpacks its own System.dll there), so compile from the
# framework folder and go back.
function Invoke-AlektorCompiler([scriptblock]$Compile) {
    $Folder = [Environment]::CurrentDirectory
    [Environment]::CurrentDirectory = [Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
    try { & $Compile } finally { try { [Environment]::CurrentDirectory = $Folder } catch { } }
}
