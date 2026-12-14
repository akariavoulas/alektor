# Extract just the deployment functions. No install or Windows settings change.
$ErrorActionPreference = 'Stop'
$File = Join-Path (Split-Path $PSScriptRoot) 'installer/windows.ps1'
$Errors = $null
$Tree = [Management.Automation.Language.Parser]::ParseFile($File,[ref]$null,[ref]$Errors)
if ($Errors) { throw $Errors[0] }
foreach ($Function in $Tree.FindAll({param($n)
    $n -is [Management.Automation.Language.FunctionDefinitionAst] -and
    $n.Name -in @('Remove-AlektorIdentity','Install-AlektorSensor')
}, $true)) {
    . ([scriptblock]::Create($Function.Extent.Text.Replace('$PSScriptRoot','$Stage')))
}
$Stage = $PSScriptRoot
$InstallDir = Join-Path $Stage 'test only'
$IdentityKey = 'test'
$script:Registered = $null
$script:Saved = $null
$script:Starts = 0
$script:Deployments = 0
$script:Removed = 0
$script:Signature = 'NotSigned'
$script:Version = '2.6.0.0'
$script:Steps = @()
function Write-AlektorLog($Step) { $script:Steps += $Step }
function Test-AlektorExternalLocation { return $true }
function Test-Path { return $true }
$script:Busy = 0
$script:InUse = 0
$script:Waits = 0
function Start-Sleep { $script:Waits++ }
function Copy-Item($Source, $Destination, [switch]$Force) {
    if ($script:Busy -gt 0 -and $Destination.EndsWith('Alektor.Sensor.exe')) {
        $script:Busy--
        throw (New-Object IO.IOException 'The process cannot access the file because it is being used by another process.')
    }
}
function Get-Content($LiteralPath,[switch]$Raw) { return $script:Version }
function Get-ItemProperty { return @{ SensorPackage = $script:Saved } }
function New-ItemProperty($Path,$Name,$Value,[switch]$Force) { $script:Saved = $Value }
function Remove-ItemProperty { $script:Saved = $null }
function Get-AuthenticodeSignature { @{ Status=$script:Signature; SignerCertificate=@{ Subject='CN=Test' } } }
function Get-AppxPackage { return $script:Registered }
function Add-AppxPackage($Path,$ExternalLocation) {
    if ($ExternalLocation -ne $InstallDir -or !$Path.EndsWith('.msix')) { throw 'Wrong external package' }
    if ($script:InUse -gt 0) { $script:InUse--; throw 'Deployment failed with HRESULT: 0x80073D02, the package is in use.' }
    $script:Deployments++
    $script:Registered = @{ Publisher='CN=Test'; Version=$script:Version; PackageFullName="Alektor.Sensor_$($script:Version)_neutral__test" }
}
function Start-Process($FilePath,$ArgumentList,[switch]$Wait) {
    if (!$FilePath.EndsWith('Alektor.Sensor.exe') -or $ArgumentList -ne '--consent') { throw 'Wrong consent UI' }
    $script:Starts++
}
function Show-AlektorMessage { throw 'Unexpected registration error' }
function Remove-AppxPackage($Package) {
    if ($Package -ne $script:Saved) { throw 'Unowned package' }
    $script:Registered = $null
    $script:Removed++
}
Install-AlektorSensor
if ($script:Starts -or $script:Saved) { throw 'Unsigned build requested notification access' }
$script:Signature = 'Valid'
Install-AlektorSensor
if (!$script:Saved -or $script:Starts -ne 1) { throw 'Missing registration' }
Install-AlektorSensor
if ($script:Deployments -ne 1) { throw 'Duplicate package registration' }
$script:Version = '2.6.0.1'
Install-AlektorSensor
if ($script:Deployments -ne 2 -or $script:Saved -notlike '*2.6.0.1*') { throw 'Failed upgrade' }
# A browser's short-lived native host may hold the old helper or its package.
$script:Version = '2.6.0.2'
$script:Busy = 3
$script:InUse = 2
Install-AlektorSensor
if ($script:Busy -or $script:InUse -or $script:Waits -ne 5 -or $script:Deployments -ne 3 -or
    $script:Saved -notlike '*2.6.0.2*') { throw 'A briefly locked helper stopped the upgrade' }
$script:Busy = 1000
$Stopped = $false
try { Install-AlektorSensor } catch { $Stopped = $true }
if (!$Stopped -or $script:Deployments -ne 3) { throw 'A permanently locked helper did not stop setup' }
$script:Busy = 0
Remove-AlektorIdentity
Remove-AlektorIdentity
if ($script:Registered -or $script:Saved -or $script:Removed -ne 1) { throw 'Removal failed' }
if ($script:Steps -notcontains 'sensor package registered' -or
    $script:Steps -notcontains 'sensor helper signature not verified') { throw 'Missing setup diagnosis' }
'deployment checks passed'
