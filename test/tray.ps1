# Exercise the actual tray functions with UI stand-ins on PowerShell Core or Windows.
param([string]$Node, [string]$Cli)
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:USERPROFILE '.alektor'
$Off = Join-Path $Root 'off'
$Green = 'green'
$Grey = 'grey'
$Tray = @{ Icon=''; Text='' }
$ChatItem = @{ Checked=$false; Text='' }
$CodeItem = @{ Checked=$false; Text='' }
$File = Join-Path (Split-Path $Cli) 'windows.ps1'
$Tokens = $null
$Errors = $null
$Tree = [Management.Automation.Language.Parser]::ParseFile($File,[ref]$Tokens,[ref]$Errors)
if ($Errors) { throw $Errors[0] }
$Functions = $Tree.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)
foreach ($Function in $Functions) {
    . ([scriptblock]::Create($Function.Extent.Text))
}
function Assert-AlektorTray($Chat, $Code, $Color) {
    Update-AlektorTray
    if ($Tray.Text -ne "Alektor | Chat $Chat | Code $Code" -or $Tray.Icon -ne $Color) { throw $Tray.Text }
    if ($ChatItem.Checked -ne ($Chat -eq 'ON') -or $CodeItem.Checked -ne ($Code -eq 'ON')) { throw 'Incorrect menu state' }
}
Assert-AlektorTray ON ON green
Switch-AlektorChannel chat
Assert-AlektorTray OFF ON green
Switch-AlektorChannel code
Assert-AlektorTray OFF OFF grey
Switch-AlektorChannel chat
Assert-AlektorTray ON OFF green
& $Node $Cli off
Switch-AlektorChannel code
Assert-AlektorTray OFF ON green

$Shell = New-Object PSObject
$Link = [PSCustomObject]@{ Arguments=''; TargetPath=''; WindowStyle=0 }
$Link | Add-Member ScriptMethod Save {}
$Shell | Add-Member ScriptMethod CreateShortcut { param($Path) return $Link }
foreach ($Mode in 'on','off') {
    foreach ($Switch in 'Chat','Code') {
        New-AlektorShortcut 'mock.lnk' $Mode $Switch.ToLowerInvariant()
        $Expected = ' ' + $Mode + ' "' + $Node + '" ' + $Switch.ToLowerInvariant()
        if (!$Link.Arguments.EndsWith($Expected)) { throw $Link.Arguments }
    }
}
Write-Output 'Tray and shortcuts passed'
