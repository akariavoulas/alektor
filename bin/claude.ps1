param([ValidateSet('status','close','open','message')]$Action)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$Session = (Get-Process -Id $PID).SessionId
# A Claude Code CLI can have a window, or be a child of Desktop. Neither
# the executable name, a window title nor ancestry identifies Desktop.
$Package = '^[A-Z]:\\(?:Program Files\\)?WindowsApps\\Claude_[0-9.]+_(?:x64|x86|arm64|neutral)__pzs8sxrjxfjjc\\(?:app\\)?Claude[.]exe$'
function Test-ClaudeDesktop($Process) {
    if (!$Process -or $Process.SessionId -ne $Session -or $Process.HasExited) { return $false }
    $Image = $Process.Path
    if (!$Image) { return $false }
    if ($Image -match $Package) { return $true }
    foreach ($Root in @($env:LOCALAPPDATA, "$env:LOCALAPPDATA\Programs", $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if (!$Root) { continue }
        $Prefix = '^' + [regex]::Escape($Root) + '\\(?:Claude|AnthropicClaude|Claude-Desktop)\\(?:app-[0-9.]+\\)?Claude[.]exe$'
        if ($Image -match $Prefix -and $Process.VersionInfo.ProductName -match '^Claude( Desktop)?$') {
            # Check for Electron's application archive next to classic builds.
            return (Test-Path -LiteralPath ((Split-Path $Image) + '\resources\app.asar') -PathType Leaf)
        }
    }
    return $false
}
function Get-ClaudeDesktop {
    Get-Process -Name Claude -ErrorAction SilentlyContinue | Where-Object { Test-ClaudeDesktop $_ }
}
function Show-ClaudeDialog($Text, $Buttons) {
    Add-Type -AssemblyName System.Windows.Forms
    return [Windows.Forms.MessageBox]::Show($Text, 'Alektor', $Buttons, 'Information', 'Button1', 'DefaultDesktopOnly')
}
function Request-ClaudeQuit($Processes) {
    # WM_CLOSE to all top-level windows, including hidden Electron windows.
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class AlektorQuit {
    delegate bool Callback(IntPtr window, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr param);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int id);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    public static void Close(System.Diagnostics.Process proc) {
        EnumWindows(delegate(IntPtr window, IntPtr param) {
            int id;
            GetWindowThreadProcessId(window, out id);
            if (id == proc.Id && !proc.HasExited) PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero);
            return true;
        }, IntPtr.Zero);
    }
}
'@
    foreach ($Process in $Processes) {
        try {
            if ((Test-ClaudeDesktop $Process) -and (Test-ClaudeOwner $Process)) { [AlektorQuit]::Close($Process) }
        } catch {
            if (!$Process.HasExited) { throw }
        }
    }
}
function Test-ClaudeOwner($Process) {
    $Row = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$Process.Id)" -ErrorAction Stop
    if (!$Row -or $Row.ExecutablePath -ne $Process.Path) { return $false }
    $Owner = Invoke-CimMethod -InputObject $Row -MethodName GetOwnerSid
    return $Owner.ReturnValue -eq 0 -and $Owner.Sid -eq [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
}
function Stop-ClaudeRemainder($Image) {
    foreach ($Process in @(Get-ClaudeDesktop)) {
        if ($Process.Path -ne $Image) { continue }
        try {
            # Pin the handle before the final path, session and SID checks.
            # Kill just this process, never a PID tree or an image-name group.
            $null = $Process.Handle
            if ((Test-ClaudeDesktop $Process) -and (Test-ClaudeOwner $Process) -and !$Process.HasExited) {
                $Process.Kill()
            }
        } catch {
            if (!$Process.HasExited) { throw }
        }
    }
}
function Wait-ClaudeExit($Image, $Count) {
    for ($i=0; $i -lt $Count; $i++) {
        if (!(Get-ClaudeDesktop | Where-Object Path -EQ $Image)) { return $true }
        Start-Sleep -Milliseconds 250
    }
    return !(Get-ClaudeDesktop | Where-Object Path -EQ $Image)
}
if ($Action -eq 'message') {
    Show-ClaudeDialog $env:ALEKTOR_DIALOG 'OK' | Out-Null
} elseif ($Action -eq 'status') {
    if (Get-ClaudeDesktop) { 'running' } else { 'stopped' }
} elseif ($Action -eq 'close') {
    $Processes = @(Get-ClaudeDesktop)
    if (!$Processes.Count) { return }
    $Path = $Processes[0].Path
    if ($Processes | Where-Object Path -NE $Path) { throw 'Multiple Desktop installations are running' }
    $AppId = $null
    if ($Path -match $Package) {
        $Family = 'Claude_' + (($Path -split '__')[1] -split '\\')[0] + '!'
        $AppId = (Get-StartApps | Where-Object AppID -Like "$Family*" | Select-Object -First 1).AppID
        if (!$AppId) { throw 'No registered MSIX launch target' }
    }
    if ($env:ALEKTOR_APPROVED_IMAGE -ne $Path -and (Show-ClaudeDialog $env:ALEKTOR_DIALOG 'OKCancel') -ne 'OK') {
        'cancel'; return
    }
    Request-ClaudeQuit $Processes
    if (!(Wait-ClaudeExit $Path 16)) {
        Stop-ClaudeRemainder $Path
        if (!(Wait-ClaudeExit $Path 12)) { throw 'Claude Desktop is still running' }
    }
    $Target = if ($AppId) { "shell:AppsFolder\$AppId" } else { $Path }
    @{ image = $Path; target = $Target } | ConvertTo-Json -Compress
} else {
    $Target = $env:ALEKTOR_REOPEN
    if ($Target -match '^shell:AppsFolder\\Claude_[\w.-]+![\w.-]+$') {
        Start-Process explorer.exe -ArgumentList $Target
    } elseif ($Target -and (Split-Path $Target -Leaf) -eq 'Claude.exe' -and (Test-Path -LiteralPath $Target -PathType Leaf)) {
        Start-Process -FilePath $Target
    } else { throw 'Invalid Claude launch target' }
    for ($i=0; $i -lt 40 -and !(Get-ClaudeDesktop); $i++) { Start-Sleep -Milliseconds 300 }
    if (!(Get-ClaudeDesktop)) { throw 'Claude Desktop did not restart' }
    Start-Sleep -Seconds 4
}
