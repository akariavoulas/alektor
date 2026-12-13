param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Show-AlektorMessage([string]$Text) {
    [Windows.Forms.MessageBox]::Show($Text, 'Alektor') | Out-Null
}
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Alektor'
$IdentityKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Alektor'
function Stop-AlektorTray {
    # The existing tray exits on marker removal, closing its child pipes.
    $Marker = Join-Path $env:USERPROFILE '.alektor\desktop-installed'
    if (!(Test-Path $Marker)) { return }
    try { $Existing = [Threading.Mutex]::OpenExisting('Local\AlektorTray') }
    catch [Threading.WaitHandleCannotBeOpenedException] { return }
    Remove-Item -LiteralPath $Marker
    try {
        if (!$Existing.WaitOne(12000)) { throw 'Close Alektor from the tray and retry.' }
        $Existing.ReleaseMutex()
    } catch [Threading.AbandonedMutexException] {
    } finally {
        $Existing.Dispose()
        New-Item $Marker -ItemType File -Force | Out-Null
    }
}
function Remove-AlektorIdentity {
    $Installed = (Get-ItemProperty $IdentityKey -ErrorAction SilentlyContinue).SensorPackage
    if ($Installed -notmatch '^Alektor\.Sensor_[\d.]+_neutral__[\w]+$') { return }
    $Previous = Get-AppxPackage -Name Alektor.Sensor | Where-Object { $_.PackageFullName -eq $Installed }
    if ($Previous) { Remove-AppxPackage -Package $Previous.PackageFullName -ErrorAction Stop }
    Remove-ItemProperty $IdentityKey SensorPackage
}
function Test-AlektorExternalLocation {
    $Command = Get-Command Add-AppxPackage -ErrorAction SilentlyContinue
    return ($Command -and $Command.Parameters.ContainsKey('ExternalLocation'))
}
function Install-AlektorSensor {
    $Exe = Join-Path $InstallDir 'Alektor.Sensor.exe'
    $Package = Join-Path $InstallDir 'Alektor.Sensor.msix'
    Copy-Item (Join-Path $PSScriptRoot 'Alektor.Sensor.exe') $Exe -Force
    $Incoming = Join-Path $PSScriptRoot 'Alektor.Sensor.msix'
    if (!(Test-Path $Incoming) -or !(Test-AlektorExternalLocation)) {
        Remove-AlektorIdentity
        return
    }
    Copy-Item $Incoming $Package -Force
    try {
        # AppX deployment verifies the MSIX signature and publisher. The helper
        # must itself be signed by the same publisher before we enable identity.
        $Helper = Get-AuthenticodeSignature $Exe
        if ($Helper.Status -ne 'Valid') {
            Remove-AlektorIdentity
            return
        }
        $Subject = $Helper.SignerCertificate.Subject
        $Prior = Get-AppxPackage -Name Alektor.Sensor | Where-Object { $_.Publisher -eq $Subject }
        if ($Prior -and $Prior.PackageFullName -ne (Get-ItemProperty $IdentityKey).SensorPackage) {
            throw 'Unexpected existing registration'
        }
        $Revision = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'sensor-version.txt') -Raw
        if (!$Prior -or [version]$Prior.Version -ne [version]$Revision.Trim()) {
            Add-AppxPackage -Path $Package -ExternalLocation $InstallDir -ErrorAction Stop
        }
        $Active = Get-AppxPackage -Name Alektor.Sensor | Where-Object { $_.Publisher -eq $Subject }
        if (!$Active) { throw 'Identity missing' }
        New-ItemProperty $IdentityKey SensorPackage -Value $Active.PackageFullName -Force | Out-Null
        Start-Process -FilePath $Exe -ArgumentList '--consent' -Wait
    } catch {
        Show-AlektorMessage "Notification setup failed. Window monitoring is still available. See Sensor Diagnostics.$([Environment]::NewLine)Η ρύθμιση ειδοποιήσεων απέτυχε. Ο έλεγχος παραθύρων παραμένει διαθέσιμος."
    }
}
try {
    if ($Uninstall) {
        Stop-AlektorTray
        Remove-AlektorIdentity
        $Cli = Join-Path $env:USERPROFILE '.alektor\alektor.js'
        if (Test-Path $Cli) {
            & node.exe $Cli uninstall --purge
            if ($LASTEXITCODE) { throw 'Some settings could not be restored. Check .alektor-backup files.' }
        }
        & npm.cmd uninstall --global --ignore-scripts --offline --no-audit --no-fund alektor
        if ($LASTEXITCODE) { throw 'Could not remove Alektor from npm.' }
        exit 0
    }

    $NeedsNode = !(Get-Command node.exe -ErrorAction SilentlyContinue)
    if (!$NeedsNode) { $NeedsNode = [int]((& node.exe -p 'process.versions.node').Split('.')[0]) -lt 18 }
    if ($NeedsNode) {
        & winget.exe install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
        $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
        if (!(Get-Command node.exe -ErrorAction SilentlyContinue)) { throw 'Install Node.js LTS and run Alektor setup again.' }
    }
    Stop-AlektorTray
    & npm.cmd install --global --offline --ignore-scripts --no-audit --no-fund (Join-Path $PSScriptRoot 'alektor.tgz')
    if ($LASTEXITCODE) { throw 'npm install failed.' }
    $Cli = Join-Path (& npm.cmd root --global) 'alektor\bin\alektor.js'
    [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
    & node.exe $Cli setup --installer --sensor
    if ($LASTEXITCODE) { throw 'Αποτυχία εγκατάστασης του Alektor.' }
    Install-AlektorSensor
    & node.exe $Cli desktop-install
    if ($LASTEXITCODE) { throw 'Desktop installation failed.' }
    & node.exe (Join-Path $PSScriptRoot 'pair.js')
    if ($LASTEXITCODE) { throw 'Could not create QR code. Check your ntfy server and topic in Settings.' }
    Start-Process (Join-Path $PSScriptRoot 'pair.html')
    Show-AlektorMessage "Subscribe using the QR code in your browser. Click OK to test.`nΚάνε εγγραφή με το QR στον browser. Πάτησε OK για δοκιμή."
    & node.exe $Cli test
    $Failed = $LASTEXITCODE
    $Summary = (& node.exe $Cli _summary) -join "`n"
    if ($Failed) { $Summary += "`nΔεν στάλθηκε η δοκιμή στο κινητό." }
    Show-AlektorMessage $Summary
} catch {
    Show-AlektorMessage $_.Exception.Message
    exit 1
}
