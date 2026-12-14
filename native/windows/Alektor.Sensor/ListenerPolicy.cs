namespace Alektor.Sensor;

// Back off on snapshot errors. A paused listener still takes one snapshot
// every ten minutes, so it recovers alone once the Windows notification
// service is back. A user retry or a switch change starts over at once.
internal sealed class ListenerPolicy
{
    private static readonly long[] Delays = [6000, 15000, 60000];
    internal const long Slow = 600000;
    private int failures;
    private long next;
    public bool Paused => failures > Delays.Length;
    public bool Due(long now) => now >= next;

    public void Failed(long now)
    {
        if (!Paused) failures++;
        next = now + (Paused ? Slow : Delays[failures - 1]);
    }

    public void SnapshotSucceeded()
    {
        failures = 0;
        next = 0;
    }
}

// Notification history is not a queue. Only remember short-lived IDs and
// creation times in memory, never the objects, senders, bindings or text.
internal sealed class FreshNotifications(DateTimeOffset since)
{
    private readonly HashSet<(uint Id, DateTimeOffset Created)> seen = [];

    public bool Candidate(uint id, DateTimeOffset created, DateTimeOffset now) =>
        created > since && created <= now && now - created <= TimeSpan.FromSeconds(15) && !seen.Contains((id, created));

    public bool Accept(uint id, DateTimeOffset created, DateTimeOffset now)
    {
        if (!Candidate(id, created, now)) return false;
        seen.RemoveWhere(k => now - k.Created > TimeSpan.FromSeconds(15));
        return seen.Add((id, created));
    }
}

// A browser AUMID alone never identifies the site. Require an exact origin
// label and a fixed event phrase. No title substring, arbitrary URL or body.
internal static class WebToast
{
    internal static string? Browser(string id)
    {
        string prefix = id.Split('.')[0].ToLowerInvariant();
        return prefix switch {
            "chrome" or "googlechrome" => "chrome", "msedge" => "msedge",
            "brave" or "bravebrowser" => "brave", "opera" => "opera", "vivaldi" => "vivaldi",
            "firefox" => "firefox", _ => null
        };
    }

    public static Observation? Classify(Profiles rules, string id, IEnumerable<string> values, string token, int mask)
    {
        var native = rules.FromToast(id);
        if (native != null)
        {
            if ((mask & (native.Channel == "chat" ? 1 : 2)) == 0) return null;
            return new(native.Id, Evidence.Toast(rules, values), "toast", Scope: token);
        }
        if (Browser(id) is not { } browser) return null;
        var labels = values.Take(5).Select(v => v.Length <= 160 ? v.Trim() : "").ToArray();
        var catalog = AgentCatalog.Current;
        var origins = labels.Select(v => v.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ? v[8..] : v)
            .Select(v => v.TrimEnd('/')).Where(v => catalog.Agents.Any(a => a.Sites.Contains(v, StringComparer.OrdinalIgnoreCase)))
            .Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        if (origins.Length != 1 || catalog.Route(origins[0]) is not { Generic: false } agent) return null;
        if (agent.Id == "ChatGPT" && labels.Any(v => Profiles.Match(["Codex", "Codex task completed",
            "Codex task finished", "Codex needs your input", "Codex needs approval"], v)))
            agent = catalog.Desktop("Codex")!;
        if ((agent.Bit & mask) == 0) return null;
        string state = "unclassified";
        foreach (var label in labels)
        {
            if (Profiles.Match(rules.Waiting, label) || Profiles.Match(["Codex needs your input",
                "Codex needs approval", "Your input is required", "Χρειάζεται έγκριση"], label))
                { state = "approval"; break; }
            if (Profiles.Match(rules.Complete, label) || Profiles.Match(["Codex task completed",
                "Codex task finished", "Your response is ready", "ChatGPT has responded",
                "Your task is complete", "Η απάντησή σας είναι έτοιμη"], label)) state = "done";
        }
        return new(agent.Id, state, "toast", Scope: token, Process: browser);
    }
}
