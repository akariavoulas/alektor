param([ValidateSet('status','close','open','message')]$Action)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$Session = (Get-Process -Id $PID).SessionId
function Get-ClaudeDesktop {
    # The standalone Claude Code CLI also uses the name claude.exe.
    Get-Process -Name Claude -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq $Session -and ($_.MainWindowHandle -ne 0 -or
            $_.Path -match '\\WindowsApps\\Claude_[^\\]+\\' -or
            $_.Path -match '\\(Claude|claude-desktop)\\(app-[^\\]+\\)?Claude[.]exe$')
    }
}
function Show-ClaudeDialog($Text, $Buttons) {
    Add-Type -AssemblyName System.Windows.Forms
    return [Windows.Forms.MessageBox]::Show($Text, 'Alektor', $Buttons, 'Information', 'Button1', 'DefaultDesktopOnly')
}
if ($Action -eq 'message') {
    Show-ClaudeDialog $env:ALEKTOR_DIALOG 'OK' | Out-Null
} elseif ($Action -eq 'status') {
    if (Get-ClaudeDesktop) { 'running' } else { 'stopped' }
} elseif ($Action -eq 'close') {
    $Processes = @(Get-ClaudeDesktop)
    if (!$Processes.Count) { return }
    $Path = ($Processes | Where-Object Path | Select-Object -First 1).Path
    $AppId = $null
    if (!$Path -or $Path -match '\\WindowsApps\\') {
        $AppId = (Get-StartApps | Where-Object AppID -Match '^Claude_[\w.-]+!' | Select-Object -First 1).AppID
    }
    if (!$AppId -and !$Path) { throw 'No Claude Desktop launch target' }
    if ((Show-ClaudeDialog $env:ALEKTOR_DIALOG 'OKCancel') -ne 'OK') { 'cancel'; return }
    # Never force-kill tasks, child processes or unrelated claude.exe CLIs.
    foreach ($Process in $Processes) {
        if (!$Process.HasExited -and $Process.MainWindowHandle) { [void]$Process.CloseMainWindow() }
    }
    for ($i=0; $i -lt 12 -and (Get-ClaudeDesktop); $i++) { Start-Sleep -Milliseconds 250 }
    while (Get-ClaudeDesktop) {
        if ((Show-ClaudeDialog $env:ALEKTOR_QUIT 'OKCancel') -ne 'OK') { 'cancel'; return }
    }
    if ($AppId) { "shell:AppsFolder\$AppId" } else { $Path }
} else {
    $Target = $env:ALEKTOR_REOPEN
    if ($Target -match '^shell:AppsFolder\\Claude_[\w.-]+![\w.-]+$') {
        Start-Process explorer.exe -ArgumentList $Target
    } elseif ($Target -and (Split-Path $Target -Leaf) -eq 'Claude.exe' -and (Test-Path -LiteralPath $Target -PathType Leaf)) {
        Start-Process -FilePath $Target
    } else { throw 'Invalid Claude launch target' }
    for ($i=0; $i -lt 40 -and !(Get-ClaudeDesktop); $i++) { Start-Sleep -Milliseconds 300 }
    if (!(Get-ClaudeDesktop)) { throw 'Claude Desktop did not restart' }
    Start-Sleep -Seconds 4
}
