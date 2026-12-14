param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Show-AlektorMessage([string]$Text) {
    [Windows.Forms.MessageBox]::Show($Text, 'Alektor') | Out-Null
}
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\Alektor'
$IdentityKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Alektor'
. (Join-Path $PSScriptRoot 'delivery.ps1')
. (Join-Path $PSScriptRoot 'tray.ps1')
# Register the local bridge only. Installing the extension itself is opt-in.
function Set-AlektorBrowserHost([bool]$Enable) {
    $HostFile = Join-Path $InstallDir 'browser-host.json'
    $Name = 'org.alektor.background'
    if ($Enable) {
        $Json = @{ name=$Name; description='Alektor background tabs'; type='stdio'
            path=(Join-Path $InstallDir 'Alektor.Sensor.exe')
            allowed_origins=@('chrome-extension://iijnkhnhlcjoifhbdglecjlkkpjalggi/')
        } | ConvertTo-Json
        [IO.File]::WriteAllText($HostFile, $Json, (New-Object Text.UTF8Encoding($false)))
    }
    foreach ($Browser in 'Google\Chrome','Microsoft\Edge') {
        $Key = "HKCU:\Software\$Browser\NativeMessagingHosts\$Name"
        $Current = Get-Item -LiteralPath $Key -ErrorAction SilentlyContinue
        if ($Current -and $Current.GetValue('') -ne $HostFile) { continue }
        if ($Enable) {
            if (!$Current) { New-Item -Path $Key -Force | Out-Null }
            Set-Item -LiteralPath $Key -Value $HostFile
        } elseif ($Current) { Remove-Item -LiteralPath $Key -Force }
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
    # A browser with the optional extension restarts the previous helper as its
    # native messaging host every few seconds while the broker is down. That
    # short-lived process locks the file. Wait for it instead of failing setup.
    for ($Attempt = 0; ; $Attempt++) {
        try {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Alektor.Sensor.exe') -Destination $Exe -Force
            break
        } catch {
            if ($Attempt -ge 20) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
    $Incoming = Join-Path $PSScriptRoot 'Alektor.Sensor.msix'
    if (!(Test-Path -LiteralPath $Incoming) -or !(Test-AlektorExternalLocation)) {
        Write-AlektorLog 'sensor identity package or external location unavailable'
        Remove-AlektorIdentity
        return
    }
    Copy-Item -LiteralPath $Incoming -Destination $Package -Force
    try {
        # AppX deployment verifies the MSIX signature and publisher. The helper
        # must itself be signed by the same publisher before we enable identity.
        $Helper = Get-AuthenticodeSignature -LiteralPath $Exe
        if ($Helper.Status -ne 'Valid') {
            Write-AlektorLog 'sensor helper signature not verified'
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
            # 0x80073D02: the same short-lived host still runs under the old package.
            for ($Attempt = 0; ; $Attempt++) {
                try {
                    Add-AppxPackage -Path $Package -ExternalLocation $InstallDir -ErrorAction Stop
                    break
                } catch {
                    if ($Attempt -ge 5 -or "$_" -notmatch '0x80073D02') { throw }
                    Start-Sleep -Seconds 2
                }
            }
        }
        $Active = Get-AppxPackage -Name Alektor.Sensor | Where-Object { $_.Publisher -eq $Subject }
        if (!$Active) { throw 'Identity missing' }
        New-ItemProperty $IdentityKey SensorPackage -Value $Active.PackageFullName -Force | Out-Null
        Write-AlektorLog 'sensor package registered'
        Start-Process -FilePath $Exe -ArgumentList '--consent' -Wait
    } catch {
        Write-AlektorLog 'sensor notification setup failed' $_
        Show-AlektorMessage "Notification setup failed. Window monitoring is still available. See Sensor Diagnostics.$([Environment]::NewLine)Η ρύθμιση ειδοποιήσεων απέτυχε. Ο έλεγχος παραθύρων παραμένει διαθέσιμος."
    }
}
try {
    if ($Uninstall) {
        Stop-AlektorTray
        Set-AlektorBrowserHost $false
        Remove-AlektorIdentity
        $Cli = Join-Path $env:USERPROFILE '.alektor\alektor.js'
        if (Test-Path -LiteralPath $Cli) {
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
    # npm writes UTF-8. Decode its output before using the per-user path.
    [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
    $Cli = Join-Path (& npm.cmd root --global) 'alektor\bin\alektor.js'
    & node.exe $Cli setup --installer --sensor
    if ($LASTEXITCODE) { throw 'Αποτυχία εγκατάστασης του Alektor.' }
    Install-AlektorSensor
    try { Set-AlektorBrowserHost $true } catch { Write-AlektorLog 'optional browser bridge unavailable' $_ }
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
