namespace Alektor.Sensor;

// Retain booleans only. UIA names and toast text never enter an Observation.
internal sealed class Evidence(Profiles profiles, App app, bool interrupted)
{
    private bool stop = false, send = false, allow = false, deny = false, error = false, waiting = false, done = false;
    private bool aborted = interrupted;

    public void Include(bool button, string name)
    {
        if (button)
        {
            stop |= Profiles.Match(profiles.Stop, name);
            send |= Profiles.Match(app.Send, name);
            allow |= Profiles.Match(profiles.Allow, name);
            deny |= Profiles.Match(profiles.Deny, name);
        }
        else
        {
            waiting |= Profiles.Match(profiles.Waiting, name);
            done |= Profiles.Match(profiles.Complete, name);
            aborted |= Profiles.Match(profiles.Cancelled, name);
        }
        error |= Profiles.Match(profiles.Failed, name);
    }

    public string State => aborted ? "cancelled" : waiting || (allow && deny) ? "approval" :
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
