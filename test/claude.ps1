# Exercise the real process filters and MSIX restart code without a live user session.
$ErrorActionPreference = 'Stop'
$Root = Join-Path (Split-Path $PSScriptRoot) 'bin'
$Controller = Join-Path $Root 'claude.ps1'
$script:Live = $true
$script:Decision = 'OK'
$script:Starts = 0
$script:App = [PSCustomObject]@{
    Path = 'C:\Program Files\WindowsApps\Claude_19.9903.1_x64__pzs8sxrjxfjjc\app\Claude.exe'
    SessionId = 12; MainWindowHandle = 33; HasExited = $false
}
$script:App | Add-Member ScriptMethod CloseMainWindow { $script:Live = $false; return $true }
function Get-Process($Id,$Name) {
    if ($Id) { return @{SessionId=12} }
    if ($Name -ne 'Claude') { throw 'Unexpected process request' }
    foreach ($Image in @('C:\Tools\claude.exe','C:\Users\A\.local\bin\claude.exe',
        'C:\Program Files\WindowsApps\Anthropic.ClaudeCode_2.1_x64__abc\Claude.exe',
        'C:\Program Files\WindowsApps\Claude_19.9903.1_x64__different\app\Claude.exe',
        'C:\Program Files\WindowsApps\Claude_19.9903.1_x64__pzs8sxrjxfjjc\app\resources\claude.exe',
        'C:\Other\Claude\Claude.exe', "$env:LOCALAPPDATA\Claude\claude.exe", $null)) {
        [PSCustomObject]@{Path=$Image; SessionId=12; MainWindowHandle=123; Id=7; HasExited=$false}
    }
    [PSCustomObject]@{Path=$script:App.Path; SessionId=13; MainWindowHandle=4}
    if ($script:Live) { $script:App }
}
function Get-StartApps { [PSCustomObject]@{ AppID = 'Claude_pzs8sxrjxfjjc!Claude' } }
function Start-Sleep {}
function Start-Process($FilePath, $ArgumentList) {
    if ($FilePath -ne 'explorer.exe' -or $ArgumentList -ne 'shell:AppsFolder\Claude_pzs8sxrjxfjjc!Claude') { throw 'Wrong launch target' }
    $script:Live = $true
    $script:Starts++
}
# Mock the native windows, ownership calls and user approval only.
$Source = Get-Content -LiteralPath $Controller -Raw
$Source = $Source -replace '(?s)function Show-ClaudeDialog.*?\r?\n}', 'function Show-ClaudeDialog { return $script:Decision }'
$Source = $Source -replace '(?s)function Request-ClaudeQuit.*?function Test-ClaudeOwner', 'function Request-ClaudeQuit($Processes) {
    if ($Processes.Count -ne 1 -or $Processes[0].Path -ne $script:App.Path) { throw "Wrong process for WM_CLOSE" }
    if (!$script:Hide) { $Processes[0].CloseMainWindow() | Out-Null }
}
function Test-ClaudeOwner'
$Source = $Source -replace '(?s)function Test-ClaudeOwner.*?\r?\n}', 'function Test-ClaudeOwner($Process) { return $script:Owned }'
$script:App | Add-Member ScriptMethod Kill { $script:Kills++; $script:Live = $false }
$script:Kills = 0
$script:Owned = $true
$script:Hide = $false
$env:ALEKTOR_APPROVED_IMAGE = ''
$Check = [scriptblock]::Create($Source)
if ((& $Check status) -ne 'running') { throw 'Desktop not detected' }
$script:Decision = 'Cancel'
if ((& $Check close) -ne 'cancel' -or !$script:Live) { throw 'Ignored cancellation' }
$script:Decision = 'OK'
$Closed = (& $Check close) | ConvertFrom-Json
$env:ALEKTOR_REOPEN = $Closed.target
if ($script:Kills) { throw 'Forced exit before grace period' }
if ($script:Live -or (& $Check status) -ne 'stopped') { throw 'Claude Code CLI misidentified' }
& $Check open
if (!$script:Live -or $script:Starts -ne 1) { throw 'Did not reopen' }

# Hiding to the tray leaves a background process without any window.
$script:App.MainWindowHandle = 0
$script:Hide = $true
$script:Owned = $false
$Blocked = $false
try { & $Check close } catch { $Blocked = $_.Exception.Message -like '*still running*' }
if (!$Blocked -or $script:Kills) { throw 'Wrong user or unresolved owner was terminated' }
$script:Owned = $true
$env:ALEKTOR_APPROVED_IMAGE = $Closed.image
$script:Decision = 'Cancel'
$Retried = (& $Check close) | ConvertFrom-Json
if ($Retried.target -ne $Closed.target -or $script:Live -or $script:Kills -ne 1) { throw 'Background process not stopped on approved retry' }
if ((& $Check status) -ne 'stopped') { throw 'CLI or unrelated process selected' }

$Tray = Join-Path $Root 'windows.ps1'
$Tokens = $null
$Errors = $null
$Tree = [Management.Automation.Language.Parser]::ParseFile($Tray,[ref]$Tokens,[ref]$Errors)
$Function = $Tree.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Start-AlektorCheck'},$true)
. ([scriptblock]::Create($Function.Extent.Text))
$Node = 'node.exe'
$Cli = 'path with spaces\alektor.js'
$script:NextCheck = [DateTime]::UtcNow.AddSeconds(-1)
$script:Worker = $null
$script:Runs = 0
function Start-Process($FilePath,$ArgumentList,$WindowStyle,[switch]$PassThru) {
    if ($ArgumentList -ne '"path with spaces\alektor.js" _recheck' -or $WindowStyle -ne 'Hidden') { throw 'Visible or wrong check' }
    $script:Runs++
    return @{HasExited=$false}
}
Start-AlektorCheck
Start-AlektorCheck
if ($script:Runs -ne 1 -or $script:NextCheck -lt [DateTime]::UtcNow.AddMinutes(4)) { throw 'Timer error' }
$script:NextCheck = [DateTime]::UtcNow.AddSeconds(-1)
Start-AlektorCheck
if ($script:Runs -ne 1) { throw 'Overlapping workers' }
'MSIX and login passed'
