namespace Alektor.Sensor;

// A failed foreground subscription must never hammer the Windows notification
// service. Try snapshots instead, then leave UIA running until an explicit retry.
internal sealed class ListenerPolicy
{
    private static readonly long[] Delays = [6000, 15000, 60000];
    private int failures;
    private long next;
    public bool Polling { get; private set; }
    public bool Paused => failures > Delays.Length;
    public bool Due(long now) => !Paused && now >= next;

    public void Failed(long now)
    {
        Polling = true;
        failures++;
        if (!Paused) next = now + Delays[failures - 1];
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

    public bool Accept(uint id, DateTimeOffset created, DateTimeOffset now)
    {
        if (created <= since || created > now || now - created > TimeSpan.FromSeconds(15)) return false;
        seen.RemoveWhere(k => now - k.Created > TimeSpan.FromSeconds(15));
        return seen.Add((id, created));
    }
}
