param([ValidateSet('Install','Remove','Tray','on','off')]$Action, [string]$Node)
$ErrorActionPreference = 'Stop'
$Root = Join-Path $env:USERPROFILE '.alektor'
$Cli = Join-Path $Root 'alektor.js'
$Off = Join-Path $Root 'off'
$Protocol = 'HKCU:\Software\Classes\alektor-open'
$App = 'HKCU:\Software\Classes\AppUserModelId\Alektor.Notify'
$Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Alektor.lnk'
$Menus = [Environment]::GetFolderPath('Programs')
$Shell = New-Object -ComObject WScript.Shell
function New-AlektorShortcut($File, $Mode) {
    $Link = $Shell.CreateShortcut($File)
    $Link.TargetPath = Join-Path $PSHOME 'powershell.exe'
    $Link.Arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $Root 'windows.ps1') + '" ' + $Mode + ' "' + $Node + '"'
    $Link.WindowStyle = 7
    $Link.Save()
}
if ($Action -eq 'Install') {
    New-Item -Path $Protocol -Force | Out-Null
    Set-Item $Protocol -Value 'URL:Alektor'
    New-ItemProperty $Protocol -Name 'URL Protocol' -Value '' -Force | Out-Null
    New-Item "$Protocol\shell\open\command" -Force | Out-Null
    Set-Item "$Protocol\shell\open\command" -Value ('"' + $Node + '" "' + $Cli + '" _open "%1"')
    New-Item $App -Force | Out-Null
    New-ItemProperty $App -Name 'DisplayName' -Value 'Alektor' -Force | Out-Null
    New-AlektorShortcut $Startup 'Tray'
    foreach ($Mode in 'on','off') {
        New-AlektorShortcut (Join-Path $Menus ('Alektor ' + $Mode.ToUpper() + '.lnk')) $Mode
    }
    Start-Process $Startup
    exit 0
}
if ($Action -eq 'Remove') {
    Remove-Item $Startup, (Join-Path $Menus 'Alektor ON.lnk'), (Join-Path $Menus 'Alektor OFF.lnk') -ErrorAction SilentlyContinue
    Remove-Item $Protocol, $App -Recurse -ErrorAction SilentlyContinue
    exit 0
}
if ($Action -ne 'Tray') {
    & $Node $Cli $Action
    exit $LASTEXITCODE
}

$NewInstance = $false
$Mutex = New-Object Threading.Mutex($true, 'Local\AlektorTray', [ref]$NewInstance)
if (-not $NewInstance) { exit 0 }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public class AlektorIcon { [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h); }'
function New-AlektorIcon($Color) {
    $Bitmap = New-Object Drawing.Bitmap(32,32)
    $Graphics = [Drawing.Graphics]::FromImage($Bitmap)
    $Graphics.SmoothingMode = 'AntiAlias'
    $Graphics.FillEllipse($Color, 2, 2, 28, 28)
    $Graphics.DrawEllipse([Drawing.Pens]::White, 2, 2, 28, 28)
    $Handle = $Bitmap.GetHicon()
    $Copy = [Drawing.Icon]::FromHandle($Handle).Clone()
    [AlektorIcon]::DestroyIcon($Handle) | Out-Null
    $Graphics.Dispose()
    $Bitmap.Dispose()
    return $Copy
}
$Green = New-AlektorIcon ([Drawing.Brushes]::LimeGreen)
$Grey = New-AlektorIcon ([Drawing.Brushes]::Gray)
$Tray = New-Object Windows.Forms.NotifyIcon
$Tray.ContextMenuStrip = New-Object Windows.Forms.ContextMenuStrip
$Toggle = $Tray.ContextMenuStrip.Items.Add('Toggle')
function Update-AlektorTray {
    if (Test-Path $Off) {
        $Tray.Icon = $Grey
        $Tray.Text = 'Alektor OFF'
        $Toggle.Text = 'Turn ON'
    } else {
        $Tray.Icon = $Green
        $Tray.Text = 'Alektor ON'
        $Toggle.Text = 'Turn OFF'
    }
}
$Toggle.Add_Click({
    if (Test-Path $Off) { & $Node $Cli on } else { & $Node $Cli off }
    Update-AlektorTray
})
$Tray.ContextMenuStrip.Items.Add('Test').Add_Click({ Start-Process $Node -ArgumentList ('"' + $Cli + '" test') -WindowStyle Hidden })
$Tray.ContextMenuStrip.Items.Add('Settings').Add_Click({ Start-Process notepad.exe -ArgumentList ('"' + (Join-Path $Root 'config.json') + '"') })
$Tray.ContextMenuStrip.Items.Add('Exit').Add_Click({ [Windows.Forms.Application]::Exit() })
$Timer = New-Object Windows.Forms.Timer
$Timer.Interval = 1000
$Timer.Add_Tick({
    if (-not (Test-Path (Join-Path $Root 'desktop-installed'))) { [Windows.Forms.Application]::Exit() }
    Update-AlektorTray
})
Update-AlektorTray
$Tray.Visible = $true
$Timer.Start()
try { [Windows.Forms.Application]::Run() }
finally {
    $Timer.Dispose()
    $Tray.Dispose()
    $Green.Dispose()
    $Grey.Dispose()
    $Mutex.Dispose()
}
