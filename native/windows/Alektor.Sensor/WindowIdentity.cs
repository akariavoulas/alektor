using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;
using System.Text;

namespace Alektor.Sensor;

// A Store app can own its HWND directly or appear inside an ApplicationFrameHost.
// Class names are shared by many apps and never identify an agent on their own.
internal static class WindowIdentity
{
    [DllImport("kernel32.dll")] private static extern SafeProcessHandle OpenProcess(uint rights, bool inherit, int pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int GetPackageFamilyName(SafeProcessHandle handle, ref int length, StringBuilder value);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int GetApplicationUserModelId(SafeProcessHandle handle, ref int length, StringBuilder value);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(nint hwnd, StringBuilder value, int length);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(nint hwnd, ChildWindow callback, nint state);
    private delegate bool ChildWindow(nint hwnd, nint state);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint hwnd, out int pid);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint hwnd);

    private static Agent? Package(int pid)
    {
        using var handle = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (handle.IsInvalid) return null;
        int length = 256;
        var name = new StringBuilder(length);
        var family = GetPackageFamilyName(handle, ref length, name) == 0 ? name.ToString() : null;
        length = name.Capacity;
        var appId = GetApplicationUserModelId(handle, ref length, name) == 0 ? name.ToString() : null;
        return AgentCatalog.Current.Desktop("", family, appId);
    }

    public static Agent? Resolve(nint hwnd, int pid, string process, out string match)
    {
        var buffer = new StringBuilder(128);
        GetClassName(hwnd, buffer, buffer.Capacity);
        string kind = buffer.ToString() switch {
            "ApplicationFrameWindow" => "frame", "Chrome_WidgetWin_1" => "chromium",
            "Windows.UI.Core.CoreWindow" => "core", "WinUIDesktopWin32WindowClass" => "winui",
            _ => "window"
        };
        var agent = Package(pid);
        bool frame = kind == "frame" || process.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase);
        if (agent == null && (frame || kind is "chromium" or "core" or "winui"))
        {
            try { agent = AgentCatalog.Current.Desktop("", appId: AlektorShortcut.WindowAppId(hwnd)); }
            catch (COMException) { }
            catch (UnauthorizedAccessException) { }
        }
        if (agent == null && frame)
        {
            HashSet<int> seen = [pid];
            EnumChildWindows(hwnd, (child, _) => {
                if (!IsWindowVisible(child)) return true;
                GetWindowThreadProcessId(child, out int owner);
                if (seen.Add(owner)) agent = Package(owner);
                return agent == null;
            }, 0);
        }
        match = (agent == null ? "process " : "package ") + kind;
        return agent ?? AgentCatalog.Current.Desktop(process);
    }
}
