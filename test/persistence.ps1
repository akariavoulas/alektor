param([string]$Bin)
$ErrorActionPreference = 'Stop'
$Tokens = $null
$Errors = $null
$Tree = [Management.Automation.Language.Parser]::ParseFile((Join-Path $Bin 'toast.ps1'),[ref]$Tokens,[ref]$Errors)
if ($Errors) { throw $Errors[0] }
foreach ($Function in $Tree.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)) {
    . ([scriptblock]::Create($Function.Extent.Text))
}

$Session = 22
$script:Active = 99
function Test-AlektorForeground($Handle) { return $script:Active -eq $Handle }
$Window = @{ProcessName='Claude'; MainWindowTitle='My work'; MainWindowHandle=42; SessionId=22}
$Target = @{app='Claude'; windowTitle='My work'}
$Data = @{title='One & two'; message='<ready>'; uri='alektor-open:' + ('a' * 32)}
function Assert-Sticky($Candidate) {
    $Seconds = Get-AlektorTimeout $Target $Candidate
    if ($Seconds -ne 0) { throw 'Background source got a timer' }
    $Xml = [xml](New-AlektorToastXml $Data $Seconds)
    if ($Xml.toast.scenario -ne 'reminder' -or $Xml.toast.duration -ne 'long') { throw 'Not a reminder' }
    if ($Xml.toast.launch -ne $Data.uri -or $Xml.toast.actions.action.arguments -ne $Data.uri) { throw 'Lost activation' }
    if ($Xml.toast.visual.binding.text[1] -ne $Data.message) { throw 'Lost text' }
    if (Start-AlektorCardTimer $null $Seconds) { throw 'Sticky card created a timer' }
}
Assert-Sticky $null
Assert-Sticky $Window
$script:Active = 42
foreach ($Change in @(@{ SessionId=12 }, @{ ProcessName='Other' }, @{ MainWindowHandle=0 }, @{ MainWindowTitle='Different project' })) {
    $Other = $Window.Clone()
    foreach ($Key in $Change.Keys) { $Other[$Key] = $Change[$Key] }
    Assert-Sticky $Other
}
$Seconds = Get-AlektorTimeout $Target $Window
if ($Seconds -ne 5) { throw 'Visible active app must get a short alert' }
$Xml = [xml](New-AlektorToastXml $Data $Seconds)
if ($Xml.toast.scenario -or $Xml.toast.duration -ne 'short') { throw 'Foreground should use a short toast' }
function Get-AlektorSensorWindow($Target) { return $Target.hwnd }
function Get-AlektorTab($Handle, $RuntimeId) { return @{ Current = @{ IsSelected = ($RuntimeId -eq '42.1') } } }
if ((Get-AlektorSensorTimeout @{hwnd=42}) -ne 5) { throw 'Sensor foreground card must expire' }
if ((Get-AlektorSensorTimeout @{hwnd=17}) -ne 0) { throw 'Background sensor card must stay' }
if ((Get-AlektorSensorTimeout @{hwnd=42;tab='42.2'}) -ne 0) { throw 'Hidden tab card must stay' }
if ((Get-AlektorSensorTimeout @{hwnd=42;tab='42.1'}) -ne 5) { throw 'Active tab card must expire' }
if ((Get-AlektorSensorTimeout @{hwnd=42;background=$true}) -ne 0) { throw 'Extension card must stay' }
$Form = [PSCustomObject]@{ Closed=$false }
$Form | Add-Member ScriptMethod Close { $this.Closed = $true }
$Fake = [PSCustomObject]@{ Interval=0; Started=$false; Handler=$null }
$Fake | Add-Member ScriptMethod Start { $this.Started=$true }
$Fake | Add-Member ScriptMethod Add_Tick { param($Block) $this.Handler=$Block }
function New-Object($Name) { if ($Name -ne 'Windows.Forms.Timer') { throw 'Unexpected object' }; return $Fake }
function Write-AlektorLog {}
$Timer = Start-AlektorCardTimer $Form $Seconds
if (!$Timer.Started -or $Timer.Interval -ne 5000) { throw 'Incorrect active window timeout' }
& $Timer.Handler
if (!$Form.Closed) { throw 'Active card did not close' }

# Test the real Start menu selection and URI allowlist with a fake shell.
function Get-StartApps {
    @(@{Name='Claude Code CLI';AppID='CLI'},@{Name='Claude';AppID='Claude_family!App'},@{Name='Cursor';AppID='Cursor.App'})
}
function Get-Item { return $null }
function Test-Path { return $false }
if ((Find-AlektorApp Claude) -ne 'shell:AppsFolder\Claude_family!App') { throw 'Incorrect MSIX launch' }
if ((Find-AlektorApp Cursor) -ne 'shell:AppsFolder\Cursor.App') { throw 'Incorrect app launch' }
if (Find-AlektorApp 'WrongApp') { throw 'Unapproved app' }
function Get-Item { return @{Property=@('URL Protocol')} }
if (!(Test-AlektorProtocol 'claude://')) { throw 'Claude handler missing' }
foreach ($Link in 'file:///path','vscode://file/C:/path','vscode-insiders://file/C:/path','cursor://file/C:/path','windsurf://file/C:/path') {
    if (Test-AlektorProtocol $Link) { throw "Unexpected protocol $Link" }
}
'Windows persistence passed'
