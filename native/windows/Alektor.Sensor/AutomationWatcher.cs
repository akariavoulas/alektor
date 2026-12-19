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
    private const int Button = 50000, Edit = 50004, Status = 50017, Tab = 50019, ListItem = 50007, RadioButton = 50013;
    private const int Bounds = 30001;
    private const int Selected = 30079, Invoke = 20009, SelectionChanged = 20012;
    private const int Value = 30045, Document = 50030, ClassName = 30012;
    private static readonly AgentCatalog catalog = AgentCatalog.Current;
    private IUIAutomationCondition genericButtons = null!, genericControls = null!, chatComposer = null!,
        newChat = null!, addresses = null!, visibleDocs = null!, selectedItem = null!, modes = null!;
    // Dedicated agent apps only. An editor or a terminal can be open all day with no agent in it.
    private readonly Dictionary<string, Sight> sight = [];
    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    private readonly Dictionary<nint, Surface> watched = [];
    private IUIAutomation api = null!;
    private IUIAutomationCacheRequest cache = null!;
    private IUIAutomationCondition controls = null!;
    private volatile int channels;
    // Retain provider handles, never tab titles, URLs or document content.
    private sealed record Background(Observation Origin, Agent Agent, AgentTurn Turn,
        IUIAutomationElement Page, IUIAutomationElement? Tab, long Since);
    private readonly Dictionary<(long Window, string App, string Scope), Background> pending = [];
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
        public Agent? Agent;
        public volatile Agent? Active;
        public AgentTurn? Turn;
        public IUIAutomationElement? Page, TabElement;
        public bool Browser, Detached;
        public Observation? Last;
        public ClaudeReply? Reply;
        public readonly Composer Composer = new(rules.Families);
        public long Next, Rescan, Fault;
        public int Title;
        public bool Generating;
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
                if (id == Invoke && sender.CachedControlType == Button &&
                    (Active is { } a ? catalog.StopLabel(a, sender.CachedName) != null ||
                        !a.Generic && sender.CachedAutomationId is "stop-button" or "stop-generating" or "stop-response" or "stop-streaming"
                        : Profiles.Match(rules.Stop, sender.CachedName)))
                    Interlocked.Exchange(ref Aborted, 1);
                if (id == SelectionChanged && (sender.CachedControlType == Tab ||
                    !Browser && sender.CachedControlType == ListItem))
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
        foreach (var prop in new[] { Name, ControlType, Offscreen, AutomationId, Enabled, Bounds }) cache.AddProperty(prop);
        var selection = api.CreateCacheRequest();
        selection.AddProperty(ControlType);
        // An edit field is located, never read: no value, no text pattern, no name.
        controls = api.CreateOrConditionFromArray([Type(Button), Type(Status), Type(Edit)]);
        IUIAutomationCondition Names(IEnumerable<string> names) => api.CreateOrConditionFromArray(
            names.Select(label => api.CreatePropertyCondition(Name, label)).ToArray());
        selectedItem = api.CreateAndCondition(api.CreateOrCondition(Type(Tab), Type(ListItem)),
            api.CreatePropertyCondition(Selected, true));
        // The mode switch of the Claude app was a tab strip. It is a pair of radio buttons now.
        modes = api.CreateAndCondition(Type(RadioButton), api.CreateAndCondition(
            api.CreatePropertyCondition(Selected, true), Names(profiles.Code.Concat(profiles.Cowork))));
        genericButtons = api.CreateAndCondition(Type(Button), Names(catalog.GenericLabels));
        genericControls = api.CreateOrCondition(genericButtons, api.CreateAndCondition(Type(Status),
            Names(profiles.Failed.Concat(profiles.Cancelled))));
        newChat = api.CreateAndCondition(Type(Button), api.CreateAndCondition(
            api.CreatePropertyCondition(Offscreen, false), Names(AgentEvidence.NewChat)));
        // Match a fixed empty-composer placeholder without requesting any
        // edit value or copying a user-provided prompt into the cache.
        chatComposer = api.CreateAndCondition(Type(Edit), api.CreateAndCondition(
            api.CreatePropertyCondition(Offscreen, false), Names(AgentEvidence.ChatPlaceholders)));
        visibleDocs = api.CreateAndCondition(Type(Document), api.CreatePropertyCondition(Offscreen, false));
        addresses = api.CreateAndCondition(Type(Edit), api.CreateOrConditionFromArray([
            api.CreatePropertyCondition(ClassName, "Chrome_OmniboxView"),
            api.CreatePropertyCondition(ClassName, "OmniboxViewViews"),
            api.CreatePropertyCondition(AutomationId, "urlbar-input"),
            api.CreatePropertyCondition(AutomationId, "addressEditBox"),
            api.CreatePropertyCondition(Name, "Address and search bar"),
            api.CreatePropertyCondition(Name, "Γραμμή διευθύνσεων και αναζήτησης")
        ]));
        long discovery = 0, nextBackground = 0;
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
            if (mask != 0 && now >= nextBackground)
            {
                CheckBackground(now);
                nextBackground = now + 2200;
            }
            foreach (var (hwnd, surface) in watched)
            {
                if (mask != channels || now < surface.Next ||
                    (Interlocked.Exchange(ref surface.Dirty, 0) == 0 && now < surface.Rescan)) continue;
                try { Inspect(hwnd, surface); surface.Fault = 0; }
                catch (COMException ex) when (surface.Profile == null && ex.HResult == unchecked((int)0x80040201))
                {
                    // UIA_E_ELEMENTNOTAVAILABLE. The provider can replace the
                    // root without replacing the HWND. Reacquire on discovery.
                    Inactive(hwnd, surface, "unavailable", surface.Active);
                    surface.Detached = true;
                }
                catch (Exception ex)
                {
                    if (surface.Profile == null) Inactive(hwnd, surface, "unavailable", surface.Active);
                    else
                    {
                        // The app repaints its page when a reply ends, and an element of
                        // the old page can vanish between two calls. That is no navigation:
                        // keep the turn and read again. Only a window that stays unreadable
                        // is given up, and then found again from its handle.
                        Watch("Claude", false, hwnd, surface, now);
                        if (surface.Fault == 0)
                        {
                            surface.Fault = now;
                            // For the local log only. This state is not sent to the broker.
                            report(new Observation(surface.Last?.App ?? surface.Profile.Id, "unavailable", "uia", surface.Pid, hwnd,
                                Process: surface.Process) { Controls = $"retry 0x{ex.HResult:X8}" });
                        }
                        if (now - surface.Fault < 8000) Interlocked.Exchange(ref surface.Dirty, 1);
                        else
                        {
                            Lost(surface, $"error 0x{ex.HResult:X8}");
                            surface.Detached = true;
                            surface.Fault = 0;
                        }
                    }
                }
                // Avoid expensive, repeated scans on unrelated dynamic sites.
                surface.Next = now + (surface.Last?.App == "Browser" ? 1500 : 350);
                surface.Rescan = now + (surface.Last?.State == "settling" ? 750 :
                    surface.Last?.State is "running" or "approval" ? 1200 :
                    surface.Last?.State is "ready" or "complete" ? 2200 :
                    surface.Agent != null || surface.Browser ? 2000 : 6500);
            }
            Thread.Sleep(mask == 0 ? 500 : 120);
        }
    }

    private void Discover(int mask, IUIAutomationCacheRequest selection)
    {
        var visible = new Dictionary<nint, int>();
        if (mask != 0) EnumWindows((hwnd, _) => {
            // Some application-mode browsers hide their top-level HWND instead
            // of minimizing it. Never discover new hidden windows.
            if (IsWindowVisible(hwnd) || watched.TryGetValue(hwnd, out var existing) && existing.Profile == null &&
                (existing.Active != null || pending.Keys.Any(k => k.Window == hwnd)))
            { GetWindowThreadProcessId(hwnd, out int id); visible[hwnd] = id; }
            return true;
        }, 0);
        foreach (var (key, b) in pending.ToArray())
            if ((b.Agent.Bit & mask) == 0 || !visible.TryGetValue((nint)key.Window, out int pid) || pid != b.Origin.Pid ||
                Environment.TickCount64 - b.Since > 30 * 60_000)
            {
                report(b.Origin with { State = "lost", Controls = null });
                pending.Remove(key);
            }
        foreach (var (hwnd, s) in watched.ToArray())
        {
            if (!s.Detached && visible.GetValueOrDefault(hwnd) == s.Pid &&
                (s.Browser || (mask & (s.Agent?.Bit ?? 3)) != 0) &&
                (s.Agent?.Generic != true || s.Last?.State is "running" or "settling" || hwnd == GetForegroundWindow()))
                continue;
            if (s.Detached && s.Profile == null) Park(s);
            else Lost(s, "window");
            watched.Remove(hwnd);
            Try(() => api.RemoveStructureChangedEventHandler(s.Root, s));
            Try(() => api.RemovePropertyChangedEventHandler(s.Root, s));
            if (s.InvokeSubscribed) Try(() => api.RemoveAutomationEventHandler(Invoke, s.Root, s));
            Try(() => api.RemoveAutomationEventHandler(SelectionChanged, s.Root, s));
            if (api is IUIAutomation5 v5) Try(() => v5.RemoveNotificationEventHandler(s.Root, s));
        }
        foreach (var (hwnd, pid) in visible)
        {
            if (watched.ContainsKey(hwnd) || !IsWindowVisible(hwnd)) continue;
            Try(() => {
                string name = "";
                Try(() => {
                    using var process = Process.GetProcessById(pid);
                    name = process.ProcessName;
                });
                var profile = profiles.Apps.FirstOrDefault(a => a.Id == "Claude" &&
                    a.Processes.Contains(name, StringComparer.OrdinalIgnoreCase));
                string match = "";
                var agent = profile != null ? null : WindowIdentity.Resolve(hwnd, pid, name, out match);
                bool browser = agent == null && catalog.Browser(name) != null;
                bool generic = profile == null && !browser && agent == null;
                if (generic)
                {
                    // Unknown desktop apps are probed only in the foreground,
                    // by exact literal button conditions. Never subscribe globally.
                    if (hwnd != GetForegroundWindow() || pid == Environment.ProcessId) return;
                    agent = catalog.Other;
                }
                // The Claude app holds a chat mode and a code mode in one window.
                if (!browser && (mask & (agent?.Bit ?? 3)) == 0) return;
                if (agent != null && !generic)
                {
                    if (!agent.Processes.Contains(name, StringComparer.OrdinalIgnoreCase) &&
                        !name.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase))
                        name = "Packaged";
                    report(new Observation(agent.Id, "found", "uia", pid, hwnd, Process: name) { Controls = match });
                }
                IUIAutomationElement? root = null;
                Try(() => root = api.ElementFromHandle(hwnd));
                if (root == null)
                {
                    if (agent != null && !generic)
                        report(new Observation(agent.Id, "unavailable", "uia", pid, hwnd, Process: name));
                    return;
                }
                if (generic)
                {
                    // Last resort for an unrecognized desktop host. Both
                    // ChatGPT-specific empty composer and navigation must be
                    // present in this foreground window. No title matching.
                    if (root.FindFirst(Descendants, chatComposer) != null && root.FindFirst(Descendants, newChat) != null)
                    {
                        generic = false;
                        agent = catalog.Desktop("ChatGPT");
                        name = "Unknown";
                        report(new Observation("ChatGPT", "found", "uia", pid, hwnd, Process: name)
                            { Controls = "Edit ChatGPT | Button New chat" });
                    }
                    else if (!HasGenericStop(root)) return;
                }
                var s = new Surface(pid, generic ? "Unknown" : name, profile, root, profiles)
                    { Agent = agent, Browser = browser };
                watched.Add(hwnd, s);
                Try(() => api.AddStructureChangedEventHandler(root, Subtree, null, s));
                Try(() => api.AddPropertyChangedEventHandler(root, Subtree, null, s, [Enabled, Offscreen]));
                // No button-name subscription for unrelated browser tabs.
                if (profile != null || agent != null) SubscribeInvoke(s);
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

    private bool HasGenericStop(IUIAutomationElement root)
    {
        var matches = root.FindAllBuildCache(Descendants, genericButtons, cache);
        bool stop = false;
        for (int i = 0; i < matches.Length; ++i)
        {
            var b = matches.GetElement(i);
            if (b.CachedIsOffscreen != 0) continue;
            if (Profiles.Match(catalog.Send, b.CachedName)) return false;
            if (Profiles.Match(catalog.Stop, b.CachedName)) stop = true;
        }
        return stop;
    }

    // Walk only the ancestry of a prospective address box. A web page can
    // imitate an omnibox's name or ID, but it lives under a Document.
    private bool OutsidePage(IUIAutomationElement element, IUIAutomationElement root)
    {
        var walker = api.RawViewWalker;
        for (int i = 0; i < 32; ++i)
        {
            var parent = walker.GetParentElement(element);
            if (parent == null || parent.CurrentControlType == Document) return false;
            if (api.CompareElements(parent, root) != 0) return true;
            element = parent;
        }
        return false;
    }

    private (Agent? Agent, IUIAutomationElement? Page, string Scope) Browser(IUIAutomationElement root, out IUIAutomationElement? selected)
    {
        selected = null;
        // Use the outer, visible document. Never read a page edit, caption,
        // text pattern, tab name, response text or non-URL document content.
        var doc = root.FindFirst(Descendants, visibleDocs);
        string? address = null;
        var edit = root.FindFirst(Descendants, addresses);
        if (edit != null && edit.CurrentIsOffscreen == 0 && OutsidePage(edit, root))
        {
            if (edit.CurrentHasKeyboardFocus != 0) return default;
            address = edit.GetCurrentPropertyValue(Value) as string;
            if (address != null && catalog.Route(address) == null) return default;
        }
        if (doc == null || !OutsidePage(doc, root)) return (catalog.Route(address), null, "");
        // Document URL metadata is needed for app-mode windows, Firefox
        // and shortened addresses. Never use an editable document's value.
        string? document = null;
        Try(() => {
            if (doc.GetCurrentPropertyValue(30046) is false) return;
            foreach (int property in new[] { Value, 30093 })
            {
                if (doc.GetCurrentPropertyValue(property) is not string uri ||
                    !uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) continue;
                document = uri;
                break;
            }
        });
        var result = catalog.Route(address, document);
        var tab = root.FindFirst(Descendants, api.CreateAndCondition(Type(Tab), api.CreatePropertyCondition(Selected, true)));
        selected = tab != null && OutsidePage(tab, root) ? tab : null;
        string scope = selected != null ? string.Join(".", selected.GetRuntimeId()) + "-" : "";
        return (result, doc, scope + string.Join(".", doc.GetRuntimeId()));
    }

    private void Park(Surface s)
    {
        var last = s.Last;
        if (last?.State is "hidden" or "nodocument" or "noaddress" or "unavailable" or "idle")
        { s.Last = null; return; }
        if (last == null || s.Active is not { Generic: false } agent || s.Page == null ||
            s.Turn is not { Pending: true } turn || s.Aborted != 0 || pending.Count >= 32)
        { Lost(s); return; }
        turn.Suspend();
        pending[(last.Window, last.App, last.Scope)] =
            new(last, agent, turn, s.Page, s.TabElement, Environment.TickCount64);
        report(last with { State = "background", Controls = null });
        s.Last = null;
        s.Active = null;
        s.Turn = null;
        s.Page = s.TabElement = null;
    }

    private void CheckBackground(long now)
    {
        foreach (var b in pending.Values.ToArray())
        {
            if ((channels & b.Agent.Bit) == 0) continue;
            try
            {
                var evidence = new AgentEvidence(profiles, b.Agent);
                if (b.Tab != null)
                {
                    if (string.Join(".", b.Tab.GetRuntimeId()) != b.Origin.Tab) continue;
                    // ItemStatus only. A changed page title, loading spinner or
                    // attention indicator cannot distinguish success from failure.
                    var status = b.Tab.GetCurrentPropertyValue(30026) as string;
                    evidence.Include(false, status);
                    if (evidence.Failed || evidence.Cancelled || evidence.Approval || evidence.Done)
                    {
                        PublishBackground(b, evidence, now);
                        continue;
                    }
                }
                // Query the original page only, never the newly selected tab.
                // Some providers keep the document alive when minimized.
                if (b.Origin.Scope.Length > 0)
                {
                    string prefix = b.Origin.Tab == null ? "" : b.Origin.Tab + "-";
                    if (prefix + string.Join(".", b.Page.GetRuntimeId()) != b.Origin.Scope) continue;
                }
                var controlsNow = b.Page.FindAllBuildCache(Descendants, controls, cache);
                for (int i = controlsNow.Length - 1; i >= 0; --i)
                {
                    var c = controlsNow.GetElement(i);
                    if (c.CachedControlType == Edit) continue;
                    evidence.Include(c.CachedControlType == Button, c.CachedName, c.CachedIsEnabled != 0, c.CachedAutomationId);
                }
                PublishBackground(b, evidence, now);
            }
            catch (Exception ex) when (ex is COMException or InvalidOperationException or UnauthorizedAccessException or ArgumentException)
            { b.Turn.Suspend(); }
        }
    }

    private void PublishBackground(Background b, AgentEvidence evidence, long now)
    {
        if (evidence.Running && !evidence.Approval && !evidence.Cancelled && !evidence.Failed)
        {
            b.Turn.Update(evidence, now, false);
            b.Turn.Suspend();
            return;
        }
        if (!evidence.Done && !evidence.Approval && !evidence.Cancelled && !evidence.Failed &&
            !evidence.Ready) { b.Turn.Suspend(); return; }
        var state = b.Turn.Update(evidence, now, false);
        if (state is "unknown" or "ready" or "running") return;
        report(b.Origin with { Source = "uia", State = state, Controls = evidence.Controls });
        if (!b.Turn.Pending) pending.Remove((b.Origin.Window, b.Origin.App, b.Origin.Scope));
    }

    private void Inactive(nint hwnd, Surface s, string state, Agent? agent = null)
    {
        string id = (agent ?? s.Agent)?.Id ?? "Browser";
        if (s.Last?.State == state && s.Last.App == id) return;
        Park(s);
        if (s.Browser && s.InvokeSubscribed)
        {
            Try(() => api.RemoveAutomationEventHandler(Invoke, s.Root, s));
            s.InvokeSubscribed = false;
        }
        if (agent?.Generic == true || s.Agent?.Generic == true) return;
        s.Last = new Observation(id, state, "uia", s.Pid, hwnd, Process: s.Process);
        report(s.Last);
    }

    private void InspectAgent(nint hwnd, Surface s)
    {
        if (IsIconic(hwnd) || !IsWindowVisible(hwnd))
        {
            if (s.Last?.State != "hidden") Inactive(hwnd, s, "hidden", s.Active);
            return;
        }
        IUIAutomationElement? selected = null;
        var (agent, page, scope) = s.Browser ? Browser(s.Root, out selected) : (s.Agent, s.Root, "");
        if (agent == null) { Inactive(hwnd, s, "noaddress"); return; }
        if ((channels & agent.Bit) == 0) { Inactive(hwnd, s, "idle"); return; }
        if (page == null) { Inactive(hwnd, s, "nodocument", agent); return; }
        if (agent.Generic && s.Active?.Generic != true && !HasGenericStop(page))
        {
            if (s.Browser) Inactive(hwnd, s, "idle");
            return;
        }
        if (Interlocked.Exchange(ref s.Navigation, 0) != 0 ||
            s.Last?.App != agent.Id || s.Last.Scope != scope)
        {
            if (s.Browser) Park(s);
            else Lost(s);
            Interlocked.Exchange(ref s.Aborted, 0);
        }
        if (pending.Remove((hwnd, agent.Id, scope), out var prior) && prior.Origin.Pid == s.Pid)
        {
            s.Turn = prior.Turn;
            s.Turn.Suspend();
        }
        s.Page = page;
        s.TabElement = selected;
        s.Active = agent;
        SubscribeInvoke(s);
        var buttons = page.FindAllBuildCache(Descendants, agent.Generic ? genericControls : controls, cache);
        var evidence = new AgentEvidence(profiles, agent);
        var frame = agent.Generic ? null : new List<Control>();
        // Long chat histories can exceed 512 buttons. Include the composer at
        // the end of the tree and never treat a truncated scan as completion.
        for (int i = buttons.Length - 1; i >= 0; --i)
        {
            var b = buttons.GetElement(i);
            if (b.CachedIsOffscreen != 0) continue;
            int type = b.CachedControlType;
            if (frame != null && type is Button or Edit && frame.Count < 1024) frame.Add(Shape(b, type));
            if (type != Edit) evidence.Include(type == Button, b.CachedName, b.CachedIsEnabled != 0, b.CachedAutomationId);
        }
        if (frame != null) evidence.Behavior(s.Composer.Observe(frame), s.Turn?.Pending == true);
        if (!s.Browser && agent.Id is "ChatGPT" or "Codex" or "Copilot" or "Perplexity")
            Watch(agent.Id, evidence.Running || evidence.Ready || evidence.Approval || evidence.Done || evidence.Failed ||
                evidence.Cancelled || evidence.Composer, hwnd, s, Environment.TickCount64);
        if (agent.Id == "ChatGPT" && !evidence.Running && !evidence.Ready)
            Try(() => {
                if (page.FindFirst(Descendants, chatComposer) != null) evidence.EmptyComposer();
            });
        if (Volatile.Read(ref s.Navigation) != 0 || !IsWindowVisible(hwnd) || IsIconic(hwnd))
        { Park(s); return; }
        bool aborted = Interlocked.Exchange(ref s.Aborted, 0) != 0;
        bool hint = Interlocked.Exchange(ref s.Completed, 0) != 0;
        string state = (s.Turn ??= new AgentTurn()).Update(evidence, Environment.TickCount64, agent.Generic, aborted);
        var obs = new Observation(agent.Id, state, hint ? "uia5" : "uia", s.Pid, hwnd, scope, Process: s.Process)
            { Controls = evidence.Controls, Tab = selected == null ? null : string.Join(".", selected.GetRuntimeId()) };
        if (obs != s.Last || state is "running" or "ready" or "settling" or "complete") report(obs);
        s.Last = obs;
        if (agent.Generic && state is "complete" or "cancelled" or "failed" or "ready")
        {
            if (s.Browser) Inactive(hwnd, s, "idle");
            else Lost(s);
        }
    }

    // The reason is one of a few fixed words or an HRESULT. It stays in the local log.
    private void Lost(Surface s, string? reason = null)
    {
        if (s.Last is { } last) report(last with { State = "lost", Url = null, Controls = reason });
        s.Turn = null;
        s.Active = null;
        s.Reply = null;
        s.Last = null;
    }

    private static Control Shape(IUIAutomationElement e, int type)
    {
        var r = e.CachedBoundingRectangle;
        return new(type == Button, type == Edit, type == Button ? e.CachedName : null, e.CachedIsEnabled != 0,
            r.left, r.top, r.right, r.bottom);
    }

    // Says once that an app was in front for a long time with nothing recognised in it.
    private void Watch(string app, bool seen, nint hwnd, Surface s, long now)
    {
        if (!sight.TryGetValue(app, out var watch)) sight[app] = watch = new Sight();
        if (watch.Observe(seen, hwnd == GetForegroundWindow() && !IsIconic(hwnd), now))
            report(new Observation(app, "blind", "uia", s.Pid, hwnd, Process: s.Process) { Controls = "—" });
    }

    private void Inspect(nint hwnd, Surface s)
    {
        var app = s.Profile;
        if (app == null) { InspectAgent(hwnd, s); return; }
        SubscribeInvoke(s);
        var sel = s.Root.FindFirst(Descendants, selectedItem);
        string scope = sel == null ? "" : string.Join(".", sel.GetRuntimeId());
        string? mode = sel?.CurrentControlType == Tab ? sel.CurrentName : s.Root.FindFirst(Descendants, modes)?.CurrentName;
        string id = app.Id;
        if (Profiles.Match(profiles.Cowork, mode)) id = (app = profiles.Apps.First(a => a.Id == "Cowork")).Id;
        // A session on this computer also reports through its hooks, and the broker
        // prefers those. A session that runs elsewhere has no other witness than this.
        else if (Profiles.Match(profiles.Code, mode)) id = "Claude Code";
        if ((channels & (id == "Claude Code" ? 2 : 1)) == 0) { Lost(s, "off"); return; }
        // Compared only. The title is never kept, logged or sent.
        int title = (s.Root.CurrentName ?? "").GetHashCode();
        bool moved = Interlocked.Exchange(ref s.Navigation, 0) != 0;
        if (moved || s.Last?.Scope != scope || s.Last?.App != id)
            Lost(s, moved ? "navigation" : s.Last?.App != id ? "app" : "scope");
        var found = s.Root.FindAllBuildCache(Descendants, controls, cache);
        bool desktop = app.Id == "Claude";
        bool aborted = Interlocked.Exchange(ref s.Aborted, 0) != 0;
        var evidence = new Evidence(profiles, app, aborted);
        var hint = Interlocked.Exchange(ref s.Completed, 0) != 0;
        var frame = new List<Control>();
        // The message box is at the end of the tree. A long conversation holds
        // hundreds of buttons before it, so read from the end.
        for (int i = found.Length - 1, visible = 0; i >= 0 && visible < 4096; --i)
        {
            var b = found.GetElement(i);
            if (b.CachedIsOffscreen != 0) continue;
            ++visible;
            int type = b.CachedControlType;
            if (type is Button or Edit && frame.Count < 1024) frame.Add(Shape(b, type));
            if (type != Edit) evidence.Include(type == Button, b.CachedName,
                desktop ? b.CachedAutomationId : null, !desktop || b.CachedIsEnabled != 0);
        }
        var signals = s.Composer.Observe(frame, s.Reply?.Active == true);
        evidence.Behavior(signals, s.Reply?.Active == true);
        if (desktop && (!IsWindowVisible(hwnd) || Volatile.Read(ref s.Navigation) != 0)) { Lost(s, "navigation-late"); return; }
        // Another conversation was opened while this one was still answering.
        // The reply did not end. It only left the screen.
        if (desktop && s.Last != null && s.Title != title && s.Generating && !evidence.Generating) Lost(s, "conversation");
        s.Title = title;
        s.Generating = evidence.Generating;
        long now = Environment.TickCount64;
        var state = desktop ? (s.Reply ??= new ClaudeReply()).Update(evidence, now, IsIconic(hwnd))
                            : evidence.State;
        Watch("Claude", state != "unknown" || signals.Composer || evidence.Controls != "—", hwnd, s, now);
        var obs = new Observation(id, state, hint ? "uia5" : "uia", s.Pid, hwnd, scope, null, s.Process)
            { Controls = desktop ? evidence.Controls : null };
        // After a failed reading the log and the diagnostics window show the state again.
        if (obs != s.Last || s.Fault != 0 || state is "ready" or "complete" or "running" or "settling") report(obs);
        s.Last = obs;
    }
}
