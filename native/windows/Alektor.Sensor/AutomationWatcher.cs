using System.Diagnostics;
using System.Runtime.InteropServices;
using Interop.UIAutomationClient;

namespace Alektor.Sensor;

// COM subscriptions and queries stay on one windowless MTA thread. Provider callbacks
// just invalidate the snapshot. No text pattern, keyboard, clipboard or invoke calls.
internal sealed class AutomationWatcher(Profiles profiles, Action<Observation> report)
{
    private const TreeScope Subtree = TreeScope.TreeScope_Subtree;
    private const TreeScope Descendants = TreeScope.TreeScope_Descendants;
    private const int ControlType = 30003, Name = 30005, Enabled = 30010, AutomationId = 30011, Offscreen = 30022;
    private const int Button = 50000, Edit = 50004, Status = 50017, Tab = 50019, ListItem = 50007;
    private const int Selected = 30079, Invoke = 20009, SelectionChanged = 20012;
    private const int Value = 30045;
    private readonly Dictionary<nint, Surface> watched = [];
    private IUIAutomation api = null!;
    private IUIAutomationCacheRequest cache = null!;
    private IUIAutomationCondition controls = null!;
    private volatile int channels;
    public long Heartbeat = Environment.TickCount64;
    public void Enable(int mask) => channels = mask;

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback, nint state);
    private delegate bool EnumWindow(nint hwnd, nint state);
    [DllImport("user32.dll")] private static extern bool IsIconic(nint hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint hwnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint hwnd, out int pid);

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    private sealed class Surface(int pid, string process, App? profile, IUIAutomationElement root, Profiles rules)
        : IUIAutomationStructureChangedEventHandler, IUIAutomationPropertyChangedEventHandler,
          IUIAutomationNotificationEventHandler, IUIAutomationEventHandler
    {
        public readonly int Pid = pid;
        public readonly string Process = process;
        public readonly App? Profile = profile;
        public readonly IUIAutomationElement Root = root;
        public Observation? Last;
        public ClaudeReply? Reply;
        public long Next, Rescan;
        public int Dirty = 1, Aborted, Completed, Navigation;
        public bool InvokeSubscribed;
        public void HandleStructureChangedEvent(IUIAutomationElement sender, StructureChangeType change, int[] ids)
            => Interlocked.Exchange(ref Dirty, 1);
        public void HandlePropertyChangedEvent(IUIAutomationElement sender, int id, object unused)
            => Interlocked.Exchange(ref Dirty, 1);
        public void HandleNotificationEvent(IUIAutomationElement sender, NotificationKind kind,
            NotificationProcessing processing, string ignoredText, string ignoredId)
        {
            // NotificationKind.ActionCompleted is a hint, never a standalone "done".
            if ((int)kind == 2) Interlocked.Exchange(ref Completed, 1);
            if ((int)kind == 3) Interlocked.Exchange(ref Aborted, 1);
            Interlocked.Exchange(ref Dirty, 1);
        }
        public void HandleAutomationEvent(IUIAutomationElement sender, int id)
        {
            try
            {
                if (id == Invoke && sender.CachedControlType == Button && Profiles.Match(rules.Stop, sender.CachedName))
                    Interlocked.Exchange(ref Aborted, 1);
                if (id == SelectionChanged && sender.CachedControlType is Tab or ListItem)
                    Interlocked.Exchange(ref Navigation, 1);
            }
            catch (COMException) { }
            Interlocked.Exchange(ref Dirty, 1);
        }
    }

    private IUIAutomationCondition Type(int id) => api.CreatePropertyCondition(ControlType, id);

    public void Run()
    {
        api = new CUIAutomation8();
        if (api is IUIAutomation2 v2) { v2.ConnectionTimeout = 1500; v2.TransactionTimeout = 2000; }
        cache = api.CreateCacheRequest();
        foreach (var prop in new[] { Name, ControlType, Offscreen, AutomationId, Enabled }) cache.AddProperty(prop);
        var selection = api.CreateCacheRequest();
        selection.AddProperty(ControlType);
        controls = api.CreateOrConditionFromArray([Type(Button), Type(Status)]);
        long discovery = 0;
        int previous = 0;
        while (true)
        {
            long now = Environment.TickCount64;
            Interlocked.Exchange(ref Heartbeat, now);
            int mask = channels;
            if (mask != previous || (mask != 0 && now >= discovery))
            {
                Discover(mask, selection);
                previous = mask;
                discovery = now + 2000;
            }
            foreach (var (hwnd, surface) in watched)
            {
                if (mask != channels || now < surface.Next ||
                    (Interlocked.Exchange(ref surface.Dirty, 0) == 0 && now < surface.Rescan)) continue;
                try { Inspect(hwnd, surface); }
                catch { Lost(surface); }
                surface.Next = now + 350;
                surface.Rescan = now + (surface.Last?.State == "settling" ? 750 :
                    surface.Last?.State is "running" or "approval" ? 1200 :
                    surface.Last?.State is "ready" or "complete" ? 2200 : 6500);
            }
            Thread.Sleep(mask == 0 ? 500 : 120);
        }
    }

    private void Discover(int mask, IUIAutomationCacheRequest selection)
    {
        var visible = new Dictionary<nint, int>();
        if (mask != 0) EnumWindows((hwnd, _) => {
            if (IsWindowVisible(hwnd)) { GetWindowThreadProcessId(hwnd, out int id); visible[hwnd] = id; }
            return true;
        }, 0);
        foreach (var (hwnd, s) in watched.ToArray())
        {
            if (visible.GetValueOrDefault(hwnd) == s.Pid &&
                (mask & (s.Profile?.Channel == "code" ? 2 : 1)) != 0) continue;
            Lost(s);
            watched.Remove(hwnd);
            Try(() => api.RemoveStructureChangedEventHandler(s.Root, s));
            Try(() => api.RemovePropertyChangedEventHandler(s.Root, s));
            if (s.InvokeSubscribed) Try(() => api.RemoveAutomationEventHandler(Invoke, s.Root, s));
            Try(() => api.RemoveAutomationEventHandler(SelectionChanged, s.Root, s));
            if (api is IUIAutomation5 v5) Try(() => v5.RemoveNotificationEventHandler(s.Root, s));
        }
        foreach (var (hwnd, pid) in visible)
        {
            if (watched.ContainsKey(hwnd)) continue;
            Try(() => {
                using var process = Process.GetProcessById(pid);
                string name = process.ProcessName;
                var profile = profiles.Apps.FirstOrDefault(a => a.Processes.Contains(name, StringComparer.OrdinalIgnoreCase));
                if (profile == null && name is not ("chrome" or "msedge")) return;
                if ((mask & (profile?.Channel == "code" ? 2 : 1)) == 0) return;
                var root = api.ElementFromHandle(hwnd);
                if (root == null) return;
                var s = new Surface(pid, name, profile, root, profiles);
                watched.Add(hwnd, s);
                Try(() => api.AddStructureChangedEventHandler(root, Subtree, null, s));
                Try(() => api.AddPropertyChangedEventHandler(root, Subtree, null, s, [Enabled, Offscreen]));
                // No button-name subscription for unrelated browser tabs.
                if (profile != null) SubscribeInvoke(s);
                Try(() => api.AddAutomationEventHandler(SelectionChanged, root, Subtree, selection, s));
                if (api is IUIAutomation5 v5) Try(() => v5.AddNotificationEventHandler(root, Subtree, null, s));
            });
        }
    }

    private static void Try(Action action) { try { action(); } catch (COMException) { }
        catch (UnauthorizedAccessException) { } catch (InvalidOperationException) { } catch (ArgumentException) { } catch (System.ComponentModel.Win32Exception) { } }

    private void SubscribeInvoke(Surface s)
    {
        if (s.InvokeSubscribed) return;
        Try(() => {
            api.AddAutomationEventHandler(Invoke, s.Root, Subtree, cache, s);
            s.InvokeSubscribed = true;
        });
    }

    private (App?, string?) Browser(IUIAutomationElement root)
    {
        // Only a browser toolbar address control. Never search page edits or conversation text.
        var toolbar = root.FindFirst(Descendants, Type(50021));
        var edit = toolbar?.FindFirst(Descendants, api.CreateAndCondition(Type(Edit),
            api.CreatePropertyCondition(30012, "Chrome_OmniboxView")));
        if (edit?.GetCurrentPropertyValue(Value) is not string address || address.Length > 512) return default;
        if (!address.Contains("://")) address = "https://" + address;
        if (!Uri.TryCreate(address, UriKind.Absolute, out var u) || u.Scheme != "https" ||
            u.UserInfo.Length != 0 || !u.IsDefaultPort) return default;
        string? id = u.Host switch { "claude.ai" => "Claude", "chatgpt.com" => "ChatGPT", _ => null };
        if (id == null || u.AbsolutePath.StartsWith("/code") || u.AbsolutePath.StartsWith("/codex")) return default;
        return (profiles.Apps.First(a => a.Id == id), u.GetLeftPart(UriPartial.Path));
    }

    private void Lost(Surface s)
    {
        if (s.Last is { } last) report(last with { State = "lost", Url = null, Controls = null });
        s.Reply = null;
        s.Last = null;
    }

    private void Inspect(nint hwnd, Surface s)
    {
        var app = s.Profile;
        string? url = null;
        if (app == null) (app, url) = Browser(s.Root);
        if (app == null)
        {
            if (s.InvokeSubscribed) Try(() => api.RemoveAutomationEventHandler(Invoke, s.Root, s));
            s.InvokeSubscribed = false;
            Lost(s);
            return;
        }
        SubscribeInvoke(s);
        var sel = s.Root.FindFirst(Descendants, api.CreateAndCondition(
            api.CreateOrCondition(Type(Tab), Type(ListItem)), api.CreatePropertyCondition(Selected, true)));
        string scope = sel == null ? "" : string.Join(".", sel.GetRuntimeId());
        if (app.Id == "Claude" && sel?.CurrentControlType == Tab)
        {
            if (Profiles.Match(["Code", "Κώδικας"], sel.CurrentName)) { Lost(s); return; }
            if (Profiles.Match(["Cowork", "Συνεργασία"], sel.CurrentName)) app = profiles.Apps.First(a => a.Id == "Cowork");
        }
        if (url != null)
        {
            scope += Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(url)));
            if (!System.Text.RegularExpressions.Regex.IsMatch(url,
                @"^https://(claude\.ai/chat|chatgpt\.com/c)/[A-Za-z0-9_-]{1,160}$")) url = null;
        }
        if (Interlocked.Exchange(ref s.Navigation, 0) != 0 || s.Last?.Scope != scope || s.Last?.App != app.Id)
            Lost(s);
        var buttons = s.Root.FindAllBuildCache(Descendants, controls, cache);
        bool desktop = app.Id == "Claude" && s.Profile != null;
        bool aborted = Interlocked.Exchange(ref s.Aborted, 0) != 0;
        var evidence = new Evidence(profiles, app, aborted, browser: s.Profile == null);
        var hint = Interlocked.Exchange(ref s.Completed, 0) != 0;
        for (int i = 0, count = Math.Min(buttons.Length, 512); i < count; ++i)
        {
            var b = buttons.GetElement(i);
            if (b.CachedIsOffscreen != 0) continue;
            evidence.Include(b.CachedControlType == Button, b.CachedName,
                desktop ? b.CachedAutomationId : null, !desktop || b.CachedIsEnabled != 0);
        }
        if (desktop && (!IsWindowVisible(hwnd) || Volatile.Read(ref s.Navigation) != 0)) { Lost(s); return; }
        var state = desktop ? (s.Reply ??= new ClaudeReply()).Update(evidence, Environment.TickCount64, IsIconic(hwnd))
                            : evidence.State;
        var obs = new Observation(app.Id, state, hint ? "uia5" : "uia", s.Pid, hwnd, scope, url, s.Process)
            { Controls = desktop ? evidence.Controls : null };
        if (obs != s.Last || state is "ready" or "complete" or "running" or "settling") report(obs);
        s.Last = obs;
    }
}
