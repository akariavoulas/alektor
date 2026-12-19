using System.Text.Json;
using System.Text.Json.Serialization;

namespace Alektor.Sensor;

internal sealed record App(string Id, string Channel, string[] Processes, string[] Send, string[] Toasts);

internal sealed record Profiles(App[] Apps, string[] Stop, string[] Allow, string[] Deny,
    string[] Failed, string[] Retry, string[] Cancelled, string[] Waiting, string[] Complete,
    string[] Code, string[] Cowork, Families Families)
{
    // Built into the signed executable. A label file from the broker can replace
    // button names afterwards (see Labels), never apps, processes or code.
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
        if (!p.Valid()) throw new InvalidDataException();
        return p;
    }

    private bool Valid()
    {
        string[][] labels = [Stop, Allow, Deny, Failed, Retry, Cancelled, Waiting, Complete, Code, Cowork];
        return !labels.Any(l => l.Length == 0) && !labels.Concat(Apps.SelectMany(a =>
            new[] { a.Send, a.Processes, a.Toasts })).Any(l => l.Length > 64 ||
                l.Any(s => string.IsNullOrWhiteSpace(s) || s.Length > 128 || s.Any(char.IsControl))) && Families.Valid();
    }

    // Signed package updates may only adjust labels, never expand app access.
    internal Profiles Update(Stream stream)
    {
        var next = Read(stream);
        if (!Apps.Zip(next.Apps).All(pair => pair.First.Processes.SequenceEqual(pair.Second.Processes)
            && pair.First.Toasts.SequenceEqual(pair.Second.Toasts))) throw new InvalidDataException();
        return next;
    }

    // A downloaded label file. Each list that it holds replaces the built-in
    // list. Anything that is not a list of short labels makes the whole file
    // invalid, and the caller keeps what it had.
    internal Profiles WithLabels(JsonElement desktop)
    {
        if (desktop.ValueKind != JsonValueKind.Object) throw new InvalidDataException();
        string[] List(JsonElement parent, string name, string[] current) =>
            parent.TryGetProperty(name, out var value) ? Labels.Strings(value) : current;
        var families = Families;
        if (desktop.TryGetProperty("Families", out var f))
        {
            if (f.ValueKind != JsonValueKind.Object) throw new InvalidDataException();
            families = new(List(f, "Stop", families.Stop), List(f, "Send", families.Send), List(f, "Voice", families.Voice),
                List(f, "Allow", families.Allow), List(f, "Deny", families.Deny));
        }
        var apps = Apps;
        if (desktop.TryGetProperty("Send", out var send))
        {
            if (send.ValueKind != JsonValueKind.Object) throw new InvalidDataException();
            apps = [.. Apps.Select(a => a with { Send = List(send, a.Id, a.Send) })];
        }
        var next = this with {
            Apps = apps, Families = families,
            Stop = List(desktop, "Stop", Stop), Allow = List(desktop, "Allow", Allow), Deny = List(desktop, "Deny", Deny),
            Failed = List(desktop, "Failed", Failed), Retry = List(desktop, "Retry", Retry),
            Cancelled = List(desktop, "Cancelled", Cancelled), Waiting = List(desktop, "Waiting", Waiting),
            Complete = List(desktop, "Complete", Complete), Code = List(desktop, "Code", Code), Cowork = List(desktop, "Cowork", Cowork)
        };
        if (!next.Valid() || next.Apps.Any(a => a.Send.Length == 0)) throw new InvalidDataException();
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

// Button names that the broker downloaded and checked. The broker names the file in
// ALEKTOR_LABELS when it starts the helper. Without it only the built-in names are
// used. Data only. The file is read once at start, checked again here, and ignored
// as a whole when anything in it is not a plain list of short labels.
internal static class Labels
{
    private static readonly Lazy<JsonDocument?> file = new(Open);
    // "builtin", "file" or "rejected". The broker shows it in the log.
    internal static string Source { get; private set; } = "builtin";

    private static JsonDocument? Open()
    {
        try
        {
            if (Environment.GetEnvironmentVariable("ALEKTOR_LABELS") is not { Length: > 0 } path) return null;
            var info = new FileInfo(path);
            if (!info.Exists) return null;
            if (info.Length > 131072) throw new InvalidDataException();
            var doc = JsonDocument.Parse(File.ReadAllBytes(path), new JsonDocumentOptions { MaxDepth = 8 });
            if (doc.RootElement.ValueKind != JsonValueKind.Object ||
                !doc.RootElement.TryGetProperty("schema", out var schema) || schema.ValueKind != JsonValueKind.Number ||
                schema.GetInt32() != 1) throw new InvalidDataException();
            return doc;
        }
        catch { Source = "rejected"; return null; }
    }

    internal static string[] Strings(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() is 0 or > 64) throw new InvalidDataException();
        var list = new List<string>();
        foreach (var item in value.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.String || item.GetString() is not { Length: > 0 and <= 96 } s ||
                string.IsNullOrWhiteSpace(s) || s.Any(char.IsControl)) throw new InvalidDataException();
            list.Add(s);
        }
        return [.. list];
    }

    private static T Apply<T>(T builtin, string part, Func<T, JsonElement, T> merge)
    {
        if (file.Value is not { } doc || !doc.RootElement.TryGetProperty(part, out var element)) return builtin;
        try
        {
            var merged = merge(builtin, element);
            if (Source != "rejected") Source = "file";
            return merged;
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException or InvalidOperationException or FormatException)
        { Source = "rejected"; return builtin; }
    }

    internal static Profiles Apply(Profiles builtin) => Apply(builtin, "desktop", (p, e) => p.WithLabels(e));
    internal static AgentCatalog Apply(AgentCatalog builtin) => Apply(builtin, "agents", (c, e) => c.WithLabels(e));
}
