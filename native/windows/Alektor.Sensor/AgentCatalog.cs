using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Alektor.Sensor;

internal sealed record Agent(string Id, string Channel, string Home, string[] Processes, string[] Sites,
    string[] Stop, string[] Send, string[] Approve)
{
    internal int Bit => Channel == "chat" ? 1 : 2;
    internal bool Generic => Id == "Other AI";
}

// Embedded resource. The publisher's helper signature covers both the catalog and
// the code interpreting it. A label file can replace button names afterwards
// (see Labels). It can never add a process, a site, a package or an agent.
internal sealed record AgentCatalog(Dictionary<string,string> Browsers, Dictionary<string,string> Packages,
    Dictionary<string,string> Hooks, string[] Stop, string[] Send, string[] Approve, string[] Generating, Agent[] Agents)
{
    internal static readonly AgentCatalog Current = Labels.Apply(Load());
    private static AgentCatalog Load()
    {
        using var stream = typeof(AgentCatalog).Assembly.GetManifestResourceStream("Alektor.Sensor.agents.json")!;
        return Read(stream);
    }

    internal static AgentCatalog Read(Stream stream)
    {
        if (stream.Length > 65536) throw new InvalidDataException();
        return Checked(JsonSerializer.Deserialize<AgentCatalog>(stream, new JsonSerializerOptions {
            UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
            RespectNullableAnnotations = true, RespectRequiredConstructorParameters = true
        }) ?? throw new InvalidDataException());
    }

    // Button names only. An agent that this helper does not know is skipped, so a
    // newer file still works with an older helper.
    internal AgentCatalog WithLabels(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object) throw new InvalidDataException();
        static string[] List(JsonElement parent, string name, string[] current) =>
            parent.TryGetProperty(name, out var value) ? Labels.Strings(value) : current;
        var agents = Agents;
        if (data.TryGetProperty("Agents", out var map))
        {
            if (map.ValueKind != JsonValueKind.Object) throw new InvalidDataException();
            agents = [.. Agents.Select(a => a.Generic || !map.TryGetProperty(a.Id, out var one) ? a :
                one.ValueKind != JsonValueKind.Object ? throw new InvalidDataException() :
                a with { Stop = List(one, "Stop", a.Stop), Send = List(one, "Send", a.Send), Approve = List(one, "Approve", a.Approve) })];
        }
        return Checked(this with { Agents = agents, Stop = List(data, "Stop", Stop), Send = List(data, "Send", Send),
            Approve = List(data, "Approve", Approve), Generating = List(data, "Generating", Generating) });
    }

    private static AgentCatalog Checked(AgentCatalog c)
    {
        static bool Invalid(string s) => string.IsNullOrWhiteSpace(s) || s.Length > 96 || s.Any(char.IsControl);
        var ids = new HashSet<string>();
        var sites = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var processes = new HashSet<string>(c.Browsers.Keys, StringComparer.OrdinalIgnoreCase);
        if (c.Agents.Length is < 1 or > 64 || c.Browsers.Any(p => Invalid(p.Key) || Invalid(p.Value)) ||
            c.Hooks.Any(p => !Regex.IsMatch(p.Key, "^[a-z-]+$") || Invalid(p.Value)) ||
            new[] { c.Stop, c.Send, c.Approve, c.Generating }.Any(l => l.Length is 0 or > 48 || l.Any(Invalid)))
            throw new InvalidDataException();
        foreach (var a in c.Agents)
        {
            if (Invalid(a.Id) || !Regex.IsMatch(a.Id, "^[A-Za-z0-9 ]+$") || !ids.Add(a.Id) ||
                a.Channel is not ("chat" or "code") || (!a.Generic && (!Uri.TryCreate(a.Home, UriKind.Absolute, out var u)
                    || u.Scheme != "https" || u.UserInfo.Length != 0 || !u.IsDefaultPort)) ||
                a.Sites.Any(s => Invalid(s) || !Regex.IsMatch(s, @"^[a-z0-9.-]+\.[a-z]+(/[a-z0-9-]+)*$") || !sites.Add(s)) ||
                a.Processes.Any(s => Invalid(s) || !processes.Add(s)) ||
                new[] { a.Stop, a.Send, a.Approve }.Any(l => (!a.Generic && l.Length == 0) || l.Length > 48 || l.Any(Invalid)))
                throw new InvalidDataException();
        }
        if (!ids.Contains("Other AI") || c.Packages.Any(p => Invalid(p.Key) || !ids.Contains(p.Value)))
            throw new InvalidDataException();
        return c;
    }

    public Agent Other => Agents.Single(a => a.Generic);
    public string? Browser(string? process) => Browsers.FirstOrDefault(b =>
        string.Equals(b.Key, process, StringComparison.OrdinalIgnoreCase)).Value;
    public Agent? Desktop(string process, string? family = null, string? appId = null)
    {
        foreach (var package in Packages)
            if (string.Equals(family, package.Key, StringComparison.OrdinalIgnoreCase) ||
                appId?.StartsWith(package.Key + "!", StringComparison.OrdinalIgnoreCase) == true)
                return Agents.Single(a => a.Id == package.Value);
        return Agents.FirstOrDefault(a => a.Processes.Contains(process, StringComparer.OrdinalIgnoreCase));
    }

    // Only the exact origin and fixed route prefixes select a profile. No
    // query, fragment, title or arbitrary path segment is returned or logged.
    private static Uri? Origin(string? address)
    {
        if (string.IsNullOrWhiteSpace(address) || address.Length > 4096 ||
            address.Contains('\\') || address.Any(char.IsControl)) return null;
        if (!address.Contains("://")) address = "https://" + address;
        if (!Uri.TryCreate(address, UriKind.Absolute, out var u) || u.Scheme != "https" ||
            u.UserInfo.Length != 0 || !u.IsDefaultPort || u.HostNameType != UriHostNameType.Dns) return null;
        return u;
    }

    public Agent? Route(string? address, string? document = null)
    {
        var u = Origin(address);
        var page = document?.StartsWith("https://", StringComparison.OrdinalIgnoreCase) == true ? Origin(document) : null;
        if (page != null)
        {
            // The unfocused browser may display only the host. A document
            // from a different host can be a transient navigation. Wait.
            if (u != null && !string.Equals(u.IdnHost, page.IdnHost, StringComparison.OrdinalIgnoreCase)) return null;
            if (u == null || u.AbsolutePath == "/") u = page;
        }
        if (u == null) return null;
        string path = u.IdnHost.ToLowerInvariant() + u.AbsolutePath;
        int length = 0;
        Agent? result = null;
        foreach (var a in Agents)
            foreach (var site in a.Sites)
                if (site.Length > length && (path.Equals(site, StringComparison.Ordinal) ||
                    path.StartsWith(site + "/", StringComparison.Ordinal)))
                    (result, length) = (a, site.Length);
        return result ?? Other;
    }

    internal string? StopLabel(Agent agent, string? value) =>
        Profiles.Label(Stop, value) ?? Profiles.Label(agent.Stop, value);

    // Query only these literal button names on unidentified apps or domains.
    internal string[] GenericLabels => [..Stop, ..Send];
}

internal sealed class AgentEvidence(Profiles rules, Agent agent)
{
    private static readonly AgentCatalog catalog = AgentCatalog.Current;
    public static readonly string[] ChatPlaceholders = ["Ask ChatGPT", "Ρωτήστε το ChatGPT"];
    public static readonly string[] NewChat = ["New chat", "Νέα συνομιλία"];
    private readonly HashSet<string> controls = [];
    public void EmptyComposer()
    {
        if (agent.Id != "ChatGPT") return;
        Ready = true;
        controls.Add("Edit ChatGPT");
    }
    public string Controls => controls.Count == 0 ? "—" : string.Join(" | ", controls);
    public bool Running, Ready, Approval, Cancelled, Done, Failed;
    // True when this snapshot showed a message box, even one without any known name.
    public bool Composer { get; private set; }
    // What the buttons around the message box do, whatever they are called.
    public void Behavior(Signals signals, bool pending)
    {
        if (agent.Generic) return;
        Composer = signals.Composer;
        void Note(string label) { if (controls.Count < 6) controls.Add(label); }
        if (signals.Running && !Running) { Running = true; Note(signals.Label ?? "Behavior stop"); }
        else if (signals.Ready && !Ready && !Running) { Ready = true; Note("Behavior composer"); }
        if (signals.Approval && !Approval && (pending || Running)) { Approval = true; Note("Behavior answers"); }
    }
    public void Include(bool button, string? name, bool enabled = true, string? id = null)
    {
        // Only allowlisted static IDs. Never retain a provider's raw accessible
        // name, an arbitrary AutomationId, or an edit/text/document body.
        string? matched = null;
        bool Match(string[] labels) => (matched = Profiles.Label(labels, name)) != null;
        if (button && (matched = catalog.StopLabel(agent, name)) != null) Running = true;
        else if (button && !agent.Generic && id is "stop-button" or "stop-generating" or "stop-response" or "stop-streaming")
            { Running = true; matched = id; }
        else if (button && (Match(catalog.Send) || Match(agent.Send))) Ready = true;
        else if (!button && Match(rules.Cancelled)) Cancelled = true;
        else if (!button && Match(rules.Failed)) Failed = true;
        else if (agent.Generic) return;
        else if (button && id is "send-button" or "composer-submit") { Ready = true; matched = id; }
        else if (button && enabled && (Match(agent.Approve) || Match(catalog.Approve))) Approval = true;
        else if (button && agent.Id == "ChatGPT" && (Match(NewChat) || Match(["Read aloud", "Εκφώνηση"])))
        {
            // Context only. A persistent navigation or history button does
            // not prove readiness or completion.
        }
        else if (!button && Match(catalog.Generating)) Running = true;
        else if (!button && Match(rules.Waiting)) Approval = true;
        else if (!button && Match(rules.Complete)) Done = true;
        else if (!button || !Match(rules.Retry)) return;
        if (controls.Count < 6) controls.Add((button ? "Button " : "Status ") + matched);
    }
}

// One turn per live surface. Like ClaudeReply, require a second, stable
// snapshot after Stop disappears. An unknown app must also regain Send.
internal sealed class AgentTurn
{
    private bool active, cancelled, completed, waiting, staleApproval, staleError, staleCancel;
    private long seen;
    private long? ending;

    public bool Pending => active || waiting;
    private bool suspended;
    public void Suspend()
    {
        if (!Pending) return;
        suspended = true;
        ending = null;
    }

    public string Update(AgentEvidence e, long now, bool generic, bool interrupted = false)
    {
        if (suspended)
        {
            seen = now;
            // A hidden or replaced document often exposes no controls at all.
            // Never convert that absence into an end-of-turn sample.
            if (!interrupted && !e.Ready && !e.Running && !e.Done && !e.Approval && !e.Cancelled && !e.Failed)
                { ending = null; return "unknown"; }
            if (e.Running) suspended = false;
        }
        if (active && now - seen > 12000) { active = waiting = false; ending = null; }
        if (!e.Approval) staleApproval = false;
        if (!e.Failed) staleError = false;
        if (!e.Cancelled) staleCancel = false;
        if (!active && !waiting && !e.Running)
        {
            staleApproval = e.Approval;
            staleError = e.Failed;
            staleCancel = e.Cancelled;
        }
        if (interrupted || (active || waiting) && (e.Cancelled && !staleCancel || e.Failed && !staleError))
        {
            active = completed = waiting = false;
            cancelled = e.Running;
            ending = null;
            return !interrupted && e.Failed && !staleError ? "failed" : "cancelled";
        }
        if (cancelled && e.Running) return "cancelled";
        cancelled = false;
        if ((active || waiting || e.Running) && e.Approval && !staleApproval && !generic)
        {
            waiting = true;
            active = completed = false;
            ending = null;
            return "approval";
        }
        if (generic && e.Running && e.Ready)
        {
            active = false;
            ending = null;
            return "cancelled";
        }
        if (e.Running)
        {
            active = true;
            waiting = completed = false;
            seen = now;
            ending = null;
            return "running";
        }
        if (waiting && e.Done)
        {
            waiting = false;
            // A parked page is released after its final observation. Send
            // settling first so the broker can confirm even without a resume.
            if (suspended) active = true;
            else completed = true;
        }
        if (!active) return completed ? "complete" : e.Ready ? "ready" : "unknown";
        if (generic && !e.Ready) { ending = null; return "unknown"; }
        ending ??= now;
        if (now - ending < 2000) return "settling";
        active = false;
        completed = true;
        return "complete";
    }
}
