namespace Alektor.Sensor;

internal sealed record Observation(string App, string State, string Source = "uia",
    int Pid = 0, long Window = 0, string Scope = "", string? Url = null, string? Process = null)
{
    public string? Tab { get; init; }
    // The local diagnostic details never go to the broker or delivery code.
    [System.Text.Json.Serialization.JsonIgnore]
    internal string? Controls { get; init; }
}

internal sealed class Evidence(Profiles profiles, App app, bool interrupted, bool browser = false)
{
    private bool stop, send, allow, deny, error, waiting, done, answers;
    private bool aborted = interrupted;
    private readonly List<string> matches = [];
    public readonly Dictionary<string, int> Errors = [];
    public bool Generating => stop;
    public string Controls => matches.Count == 0 ? "—" : string.Join(" | ", matches);

    // Use the canonical profile label only. Never copy raw UIA strings, dynamic
    // IDs, titles, runtime IDs or unrecognized controls to diagnostics.
    private static string SafeId(string? id) => id switch {
        null or "" => "-",
        "send" or "stop" or "retry" or "send-button" or "stop-button" or "retry-button" or
        "send-message" or "send-message-button" or "stop-generating" or "stop-generating-button" or
        "regenerate" or "regenerate-button" or "message-error" or "error" => id,
        _ => "other"
    };

    public void Include(bool button, string? name, string? automationId = null, bool enabled = true)
    {
        if (name is not { Length: > 0 and <= 160 }) return;
        string? label = null;
        bool Match(string[] names)
        {
            label = Profiles.Label(names, name);
            return label != null;
        }
        if (button && Match(profiles.Stop)) stop = true;
        else if (button && Match(app.Send)) send = true; // Send is often disabled for an empty composer.
        else if (button && Match(profiles.Allow)) allow = true;
        else if (button && Match(profiles.Deny)) deny = true;
        else if (!button && Match(profiles.Waiting)) waiting = true;
        else if (!button && Match(profiles.Complete)) done = true;
        else if (!button && Match(profiles.Cancelled)) aborted = true;
        else if (Match(profiles.Retry)) error |= app.Id != "Claude";
        else if (Match(profiles.Failed))
        {
            // A command in the conversation history is not an error on the current reply.
            error |= app.Id != "Claude" || (browser && !button);
            if (!button) Errors[label!] = 1 + Errors.GetValueOrDefault(label!);
        }
        else return;

        if (browser || app.Id != "Claude" || matches.Count >= 6) return;
        var match = $"{(button ? "Button" : "Status")} {label} id={SafeId(automationId)}{(enabled ? "" : " disabled")}";
        if (!matches.Contains(match)) matches.Add(match);
    }

    // What the buttons around the message box do, whatever they are called. Two
    // answers side by side, or one that came up alone, count only while a reply
    // is under way.
    public void Behavior(Signals signals, bool turn)
    {
        void Note(string label)
        {
            if (!browser && app.Id == "Claude" && matches.Count < 6 && !matches.Contains(label)) matches.Add(label);
        }
        if (signals.Running && !stop) { stop = true; Note(signals.Label ?? "Behavior stop"); }
        else if (signals.Ready && !send && !stop) { send = true; Note("Behavior composer"); }
        if ((signals.Approval || signals.Asked) && (turn || stop) && !(allow && deny))
        {
            answers = true;
            Note(signals.Approval ? "Behavior answers" : "Behavior answer");
        }
    }

    public string State => aborted ? "cancelled" : waiting || (allow && deny) || answers ? "approval" :
            stop ? "running" : error ? "failed" : done ? "complete" : send ? "ready" : "unknown";

    public static string Toast(Profiles profiles, IEnumerable<string> text)
    {
        string state = "unclassified";
        foreach (var item in text.Take(2))
        {
            if (Profiles.Match(profiles.Waiting, item)) return "approval";
            if (Profiles.Match(profiles.Complete, item)) state = "done";
        }
        return state;
    }
}

// One instance per Claude Desktop window and selection. Only successful UIA
// snapshots participate. Loss of the provider or navigation discards the turn.
internal sealed class ClaudeReply
{
    private Dictionary<string, int> baseline = [];
    private bool active, cancelled, completed;
    private long seen;
    private long? ending;
    public bool Active => active;

    public string Update(Evidence evidence, long now, bool minimized = false)
    {
        string state = evidence.State;
        if (state is "cancelled" or "approval")
        {
            active = completed = false;
            cancelled = state == "cancelled" && evidence.Generating;
            ending = null;
            return state;
        }
        if (cancelled && evidence.Generating) return "cancelled";
        cancelled = false;
        if (active && now - seen > 12000) { active = false; ending = null; }
        if (state == "running")
        {
            if (!active)
                foreach (var (label, count) in evidence.Errors)
                    baseline[label] = Math.Max(count, baseline.GetValueOrDefault(label));
            active = true;
            completed = false;
            seen = now;
            ending = null;
            return state;
        }
        if (!active)
        {
            baseline = evidence.Errors;
            return completed ? "complete" : state;
        }
        if (evidence.Errors.Any(e => e.Value > baseline.GetValueOrDefault(e.Key)))
        {
            active = false;
            ending = null;
            baseline = evidence.Errors;
            return "failed";
        }
        if (minimized && state == "unknown")
        {
            ending = null;
            return "unknown";
        }
        // Streaming can briefly remove all recognized controls. Keep sampling
        // this same live surface, even if Send never returns or only Retry appears.
        ending ??= now;
        if (now - ending < 2000) return "settling";
        active = false;
        completed = true;
        return "complete";
    }
}
