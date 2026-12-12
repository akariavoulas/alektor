param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Show-AlektorMessage([string]$Text) {
    [Windows.Forms.MessageBox]::Show($Text, 'Alektor') | Out-Null
}
try {
    if ($Uninstall) {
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
    & npm.cmd install --global --offline --ignore-scripts --no-audit --no-fund (Join-Path $PSScriptRoot 'alektor.tgz')
    if ($LASTEXITCODE) { throw 'npm install failed.' }
    $Cli = Join-Path (& npm.cmd root --global) 'alektor\bin\alektor.js'
    & node.exe $Cli setup
    if ($LASTEXITCODE) { throw "Check agent settings for invalid JSON or a conflicting MCP entry, then run this installer again.`nΈλεγξε τις ρυθμίσεις για σφάλμα JSON ή διπλή εγγραφή MCP και άνοιξε ξανά το πρόγραμμα εγκατάστασης." }
    & node.exe $Cli desktop-install
    if ($LASTEXITCODE) { throw 'Desktop installation failed.' }
    & node.exe (Join-Path $PSScriptRoot 'pair.js')
    if ($LASTEXITCODE) { throw 'Could not create QR code. Check your ntfy server and topic in Settings.' }
    Start-Process (Join-Path $PSScriptRoot 'pair.html')
    Show-AlektorMessage "Subscribe using the QR code in your browser. Click OK to test.`nΚάνε εγγραφή με το QR στον browser. Πάτησε OK για δοκιμή."
    & node.exe $Cli test
    if ($LASTEXITCODE) { throw 'Installed, but ntfy failed. Check your connection and choose Test in the tray.' }
    Show-AlektorMessage "Alektor verified notify_user locally. Reopen Claude Desktop and check Local MCP servers. Toggle Claude Chat and Code separately in the tray or Start menu. In Codex, trust Alektor in /hooks.`n`nΤο notify_user ελέγχθηκε τοπικά. Άνοιξε ξανά το Claude Desktop και έλεγξε τους τοπικούς MCP servers. Άλλαξε χωριστά Chat και Code από το εικονίδιο ή την Έναρξη. Στο Codex επίλεξε το Alektor στο /hooks."
} catch {
    Show-AlektorMessage $_.Exception.Message
    exit 1
}
