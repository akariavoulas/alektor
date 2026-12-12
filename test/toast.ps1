param([string]$Root)
$ErrorActionPreference = 'Stop'
# Compile the actual Win32 signatures without invoking native Windows APIs.
foreach ($Name in 'claude.ps1','toast.ps1') {
    $Source = Get-Content (Join-Path $Root $Name) -Raw
    $Native = [regex]::Match($Source, "(?s)Add-Type @'\r?\n(.*?)\r?\n'@").Groups[1].Value
    if (!$Native) { throw 'Native bindings missing' }
    Add-Type -TypeDefinition $Native
}
# Load the actual routing functions, substituting only window system calls.
$Tokens = $null
$Errors = $null
$Tree = [Management.Automation.Language.Parser]::ParseFile((Join-Path $Root 'toast.ps1'),[ref]$Tokens,[ref]$Errors)
$Functions = $Tree.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)
foreach ($Function in $Functions) {
    . ([scriptblock]::Create($Function.Extent.Text))
}
$Session = 21
$script:Windows = @(
    [PSCustomObject]@{Id=4;SessionId=21;MainWindowTitle='';MainWindowHandle=[IntPtr]::Zero;ProcessName='Code';StartTime=[DateTime]::Now}
    [PSCustomObject]@{Id=1;SessionId=44;MainWindowTitle='Project';MainWindowHandle=78;ProcessName='Code'}
    [PSCustomObject]@{Id=2;SessionId=21;MainWindowTitle='Other';MainWindowHandle=42;ProcessName='Code';StartTime=[DateTime]::Today}
    [PSCustomObject]@{Id=3;SessionId=21;MainWindowTitle='Project - Code';MainWindowHandle=55;ProcessName='Code';StartTime=[DateTime]::Today}
)
function Get-Process($Id) {
    if ($Id) { return ($script:Windows | Where-Object Id -EQ $Id) }
    return $script:Windows
}
function Get-CimInstance { return @{ ParentProcessId = 3 } }
function Set-AlektorForeground($Handle) {
    $script:Last = $Handle
    if ($Handle -eq $script:Active) { return 'active' }
    return 'raised'
}
function Write-AlektorLog {}
function Start-Process($FilePath, $ArgumentList) { $script:Links += $FilePath; $script:ArgsSeen = $ArgumentList }
function Test-AlektorProtocol($Uri) { return $script:Registered }
function Find-AlektorApp($Name) { return $script:Installed }
function Test-AlektorForeground($Handle) { return $Handle -eq $script:Active }
$script:Registered = $true
$script:Links = @()
$script:Active = 55
$Target = @{ app = 'Code'; windowTitle = 'Project'; desktopUrl = 'vscode://file/home/Project'; browserUrl = 'https://example.org/session' }
Open-AlektorTarget $Target
if ($script:Last -ne 55 -or $script:Links.Count) { throw 'Active source must dismiss' }
$Target.pid = 4
Open-AlektorTarget $Target
if ($script:Last -ne 55 -or $script:Links.Count) { throw 'Renderer was selected instead of the active parent' }
$script:Active = 0
Open-AlektorTarget $Target
if ($script:Last -ne 55 -or $script:Links[0] -ne $Target.desktopUrl) { throw 'Wrong project' }
$Target.pid = 2
Open-AlektorTarget $Target
if ($script:Last -ne 42) { throw 'PID should win' }
$Target.started = '0'
$Target.projectLink = $true
Open-AlektorTarget $Target
if ($script:Last -ne 55 -or $script:Links.Count -ne 2) { throw 'Reused process or duplicate project' }
$Chat = @{ app='Claude';desktopUrl='claude://claude.ai/chat/test';browserUrl='https://claude.ai/chat/test' }
Open-AlektorTarget $Chat
if ($script:Links[-1] -ne $Chat.desktopUrl) { throw 'Installed Claude must use the app route' }
$script:Registered = $false
$script:Installed = 'shell:AppsFolder\Claude_test!App'
Open-AlektorTarget $Chat
if ($script:Links[-1] -ne 'explorer.exe' -or $script:ArgsSeen -notlike '*Claude_test!App*') { throw 'Missing MSIX launch' }
$script:Installed = $null
Open-AlektorTarget $Chat
if ($script:Links[-1] -ne $Chat.browserUrl) { throw 'Missing browser fallback when absent' }
$count = $script:Links.Count
Open-AlektorTarget @{ app='Code';browserUrl='https://code.visualstudio.com/' }
if ($script:Links.Count -ne $count) { throw 'Focused editor also opened browser' }
'Windows routing passed'
