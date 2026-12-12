# Exercise the real process filters and MSIX restart code without a live user session.
$ErrorActionPreference = 'Stop'
$Root = Join-Path (Split-Path $PSScriptRoot) 'bin'
$Controller = Join-Path $Root 'claude.ps1'
$script:Live = $true
$script:Decision = 'OK'
$script:Starts = 0
$script:App = [PSCustomObject]@{
    Path = 'C:\Program Files\WindowsApps\Claude_19.9903.1_x64__example\app\Claude.exe'
    SessionId = 12; MainWindowHandle = 33; HasExited = $false
}
$script:App | Add-Member ScriptMethod CloseMainWindow { $script:Live = $false; return $true }
function Get-Process($Id,$Name) {
    if ($Id) { return @{SessionId=12} }
    if ($Name -ne 'Claude') { throw 'Unexpected process request' }
    [PSCustomObject]@{Path='C:\Tools\claude.exe'; SessionId=12; MainWindowHandle=0}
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
# Stub only the native dialog in the Windows helper.
$Source = Get-Content $Controller -Raw
$Source = $Source -replace '(?s)function Show-ClaudeDialog.*?\r?\n}', 'function Show-ClaudeDialog { return $script:Decision }'
$Check = [scriptblock]::Create($Source)
if ((& $Check status) -ne 'running') { throw 'Desktop not detected' }
$script:Decision = 'Cancel'
if ((& $Check close) -ne 'cancel' -or !$script:Live) { throw 'Ignored cancellation' }
$script:Decision = 'OK'
$env:ALEKTOR_REOPEN = & $Check close
if ($script:Live -or (& $Check status) -ne 'stopped') { throw 'Claude Code CLI misidentified' }
& $Check open
if (!$script:Live -or $script:Starts -ne 1) { throw 'Did not reopen' }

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
