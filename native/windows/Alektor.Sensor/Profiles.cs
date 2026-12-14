using System.Text.Json;
using System.Text.Json.Serialization;

namespace Alektor.Sensor;

internal sealed record App(string Id, string Channel, string[] Processes, string[] Send, string[] Toasts);

internal sealed record Profiles(App[] Apps, string[] Stop, string[] Allow, string[] Deny,
    string[] Failed, string[] Retry, string[] Cancelled, string[] Waiting, string[] Complete)
{
    // Embedded in the Authenticode-covered executable. No loose or downloaded selectors.
    public static Profiles Load()
    {
        using var stream = typeof(Profiles).Assembly.GetManifestResourceStream("Alektor.Sensor.profiles.json")!;
        return Read(stream);
    }

    internal static Profiles Read(Stream stream)
    {
        if (stream.Length > 32768) throw new InvalidDataException();
        var p = JsonSerializer.Deserialize<Profiles>(stream, new JsonSerializerOptions {
            UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
            RespectNullableAnnotations = true, RespectRequiredConstructorParameters = true
        }) ?? throw new InvalidDataException();
        string[] ids = ["Claude", "Cowork", "ChatGPT", "Codex", "Cursor", "VS Code"];
        if (!ids.SequenceEqual(p.Apps.Select(a => a.Id)) ||
            p.Apps.Any(a => a.Channel != (ids.Take(3).Contains(a.Id) ? "chat" : "code") || a.Send.Length == 0))
            throw new InvalidDataException();
        string[][] labels = [p.Stop, p.Allow, p.Deny, p.Failed, p.Retry, p.Cancelled, p.Waiting, p.Complete];
        if (labels.Any(l => l.Length == 0) || labels.Concat(p.Apps.SelectMany(a =>
            new[] { a.Send, a.Processes, a.Toasts })).Any(l => l.Length > 64 ||
                l.Any(s => string.IsNullOrWhiteSpace(s) || s.Length > 128 || s.Any(char.IsControl))))
            throw new InvalidDataException();
        return p;
    }

    // Signed package updates may only adjust labels, never expand app access.
    internal Profiles Update(Stream stream)
    {
        var next = Read(stream);
        if (!Apps.Zip(next.Apps).All(pair => pair.First.Processes.SequenceEqual(pair.Second.Processes)
            && pair.First.Toasts.SequenceEqual(pair.Second.Toasts))) throw new InvalidDataException();
        return next;
    }

    public static string? Label(string[] labels, string? value)
    {
        if (value is not { Length: <= 160 }) return null;
        var candidate = value.Trim().TrimEnd('.', '!', '…');
        foreach (var label in labels)
            if (string.Equals(label, candidate, StringComparison.OrdinalIgnoreCase)) return label;
        return null;
    }

    public static bool Match(string[] labels, string? value) => Label(labels, value) != null;

    public App? FromToast(string? id) => string.IsNullOrEmpty(id) || id == "Alektor.Notify" ? null :
        Apps.FirstOrDefault(a => a.Toasts.Contains(id, StringComparer.OrdinalIgnoreCase));
}
