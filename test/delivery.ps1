param([string]$Bin)
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:USERPROFILE '.alektor'
New-Item $Root -ItemType Directory -Force | Out-Null
. (Join-Path $Bin 'delivery.ps1')
$env:ALEKTOR_DELIVERY_ID = '123456789a'
$env:ALEKTOR_TARGET_FILE = Join-Path $Root 'test-token'
New-Item $env:ALEKTOR_TARGET_FILE -ItemType File -Force | Out-Null

# Compile the production interop declarations on both platforms. On Windows,
# exercise the actual property store on a disposable .lnk outside Start.
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $Bin 'AlektorShortcut.cs')))
if ([AlektorShortcut]::AppId -cne 'Alektor.Notify') { throw 'Incorrect AppUserModelID' }
$AppShortcut = Join-Path $Root 'test.lnk'
$Native = $env:OS -eq 'Windows_NT'
if ($Native) {
    $Shell = New-Object -ComObject WScript.Shell
    $Node = 'node.exe'
} else {
    Add-Type -TypeDefinition @'
public class FakeShortcut {
    public static bool Check(string path, bool repair) {
        if (!System.IO.File.Exists(path)) return false;
        if (repair) System.IO.File.WriteAllText(path, "Alektor.Notify");
        return System.IO.File.ReadAllText(path) == "Alektor.Notify";
    }
}
'@
}
foreach ($Name in 'windows.ps1','toast.ps1') {
    $Tokens = $null
    $Errors = $null
    $Tree = [Management.Automation.Language.Parser]::ParseFile((Join-Path $Bin $Name),[ref]$Tokens,[ref]$Errors)
    if ($Errors) { throw $Errors[0] }
    $Functions = $Tree.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)
    foreach ($Function in $Functions) {
        $Text = $Function.Extent.Text
        if (!$Native) { $Text = $Text.Replace('[AlektorShortcut]::Check', '[FakeShortcut]::Check') }
        . ([scriptblock]::Create($Text))
    }
}
if (!$Native) {
    function New-AlektorShortcut($File, $Mode) {
        if ($Mode -ne 'Tray') { throw 'Wrong shortcut target' }
        Set-Content -LiteralPath $File -Value 'no identity'
    }
}
function Test-Shortcut {
    if ($Native) { return [AlektorShortcut]::Check($AppShortcut, $false) }
    return [FakeShortcut]::Check($AppShortcut, $false)
}
New-AlektorShortcut $AppShortcut 'Tray'
if (Test-Shortcut) { throw 'Unexpected pre-existing identity' }
Repair-AlektorShortcut
if (!(Test-Shortcut)) { throw 'Existing shortcut was not repaired' }
Remove-Item -LiteralPath $AppShortcut
Repair-AlektorShortcut
Repair-AlektorShortcut
if (!(Test-Shortcut)) { throw 'Missing shortcut was not restored' }

# Model a signed install using a disposable link, not the real Programs folder.
$Menus = Join-Path $Root 'isolated-install'
[void][IO.Directory]::CreateDirectory($Menus)
$AppShortcut = Join-Path $Menus 'Alektor.lnk'
$env:LOCALAPPDATA = $Menus
$HelperDir = Join-Path $Menus 'Programs\Alektor'
[void][IO.Directory]::CreateDirectory($HelperDir)
[IO.File]::WriteAllText((Join-Path $HelperDir 'Alektor.Sensor.exe'), '')
$OriginalRoot = $Root
$Root = $Menus
[IO.File]::WriteAllText((Join-Path $Root 'sensor-installed'), '')
$script:Repairs = 0
$script:Result = 0
function Start-Process($FilePath, $ArgumentList, [switch]$PassThru) {
    if (!$PassThru -or !$FilePath.EndsWith('Alektor.Sensor.exe') -or $ArgumentList -ne '--repair-shortcut') {
        throw 'Unexpected helper launch'
    }
    $script:Repairs++
    $Child = [PSCustomObject]@{ ExitCode = $script:Result }
    $Child | Add-Member ScriptMethod WaitForExit { param($Milliseconds) return $Milliseconds -gt 0 }
    $Child | Add-Member ScriptMethod Dispose {}
    return $Child
}
Repair-AlektorShortcut
if ($script:Repairs -ne 1 -or (Test-Shortcut)) { throw 'Precompiled helper should have been used exclusively' }
$script:Result = 5
Repair-AlektorShortcut
if ($script:Repairs -ne 2 -or !(Test-Shortcut)) { throw 'Fallback failed after helper exit' }
$Root = $OriginalRoot
if (![IO.File]::ReadAllText((Join-Path $Root 'alektor.log')).Contains('shortcut helper failed code=0x00000005')) {
    throw 'Missing shortcut error code'
}

$Rect = @{ IsEmpty=$false; Width=90; Height=30 }
$Label = @{ Current=@{ IsOffscreen=$true; BoundingRectangle=$Rect } }
if (Test-AlektorVisibleText $Label) { throw 'Offscreen text counted as visible' }
$Label.Current.IsOffscreen = $false
$Rect.Width = 0
if (Test-AlektorVisibleText $Label) { throw 'Zero width counted as visible' }
$Rect.Width = 90
if (!(Test-AlektorVisibleText $Label)) { throw 'Expected visible text' }

function Start-Sleep {}
$script:Checks = 0
function Test-AlektorBanner($Data) {
    $script:Checks++
    return $script:Checks -eq $Data.VisibleOn
}
if (Confirm-AlektorBanner @{VisibleOn=5}) { throw 'History is not proof of visibility' }
if ($script:Checks -ne 4) { throw 'Visibility attempts missing' }
$script:Checks = 0
if ((Confirm-AlektorBanner @{VisibleOn=2}) -cne 'banner-visible') { throw 'Delayed banner missed' }
Remove-Item -LiteralPath $env:ALEKTOR_TARGET_FILE
if (Confirm-AlektorBanner @{VisibleOn=3}) { throw 'Already activated' }
try { throw 'private-conversation' } catch { Write-AlektorLog 'test failure' $_ }
$Log = Get-Content -Raw -LiteralPath (Join-Path $Root 'alektor.log')
foreach ($Expected in 'System.AppUserModel.ID Alektor.Notify verified','toast text not confirmed','toast text visible','[123456789a] test failure error=','HRESULT=0x') {
    if (!$Log.Contains($Expected)) { throw "Missing diagnostic $Expected" }
}
if ($Log.Contains('private-conversation')) { throw 'Sensitive log' }
'Windows delivery checks passed'
