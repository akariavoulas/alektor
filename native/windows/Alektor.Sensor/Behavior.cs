namespace Alektor.Sensor;

// One on-screen control of one snapshot. The name is compared and dropped:
// it is never stored between snapshots, logged or sent to the broker.
internal readonly record struct Control(bool Button, bool Edit, string? Name, bool Enabled,
    double Left, double Top, double Right, double Bottom)
{
    public double Width => Right - Left;
    public double Height => Bottom - Top;
    public bool Sized => Width > 1 && Height > 1;
}

// Word stems that describe what a button does, in any wording. An app can rename
// "Stop response" to "Stop task" or "Interrupt" and still be understood.
internal sealed record Families(string[] Stop, string[] Send, string[] Voice, string[] Allow, string[] Deny)
{
    private static string[] Words(string? name)
    {
        if (name is not { Length: > 0 and <= 64 }) return [];
        var words = name.ToLowerInvariant().Split([' ', '\t', ',', '.', ':', ';', '!', '…', '(', ')', '/', '-', '–', '—', '·'],
            StringSplitOptions.RemoveEmptyEntries);
        return words.Length is 0 or > 6 ? [] : words;
    }

    // A stem that ends with "*" matches the start of a word. Without it the whole word.
    private static bool Word(string word, string stem) => stem.EndsWith('*')
        ? word.StartsWith(stem[..^1], StringComparison.Ordinal) : word == stem;

    // The verb comes first ("Stop response", "Allow once"). Greek puts a particle
    // before it ("Να επιτρέπεται", "Να μην επιτρέπεται"), so a stem may hold two words.
    private static bool Starts(string[] stems, string[] words)
    {
        if (words.Length == 0) return false;
        foreach (var stem in stems)
        {
            int space = stem.IndexOf(' ');
            if (space < 0) { if (Word(words[0], stem)) return true; }
            else if (words.Length > 1 && Word(words[0], stem[..space]) && Word(words[1], stem[(space + 1)..])) return true;
        }
        return false;
    }

    public bool IsStop(string? name) => Starts(Stop, Words(name));
    public bool IsSend(string? name) => Starts(Send, Words(name));
    public bool IsDeny(string? name) => Starts(Deny, Words(name));
    public bool IsAllow(string? name)
    {
        var words = Words(name);
        return Starts(Allow, words) && !Starts(Deny, words);
    }
    // "Use voice mode", "Start dictation": the word can be anywhere in a short label.
    public bool IsVoice(string? name)
    {
        var words = Words(name);
        return words.Length <= 4 && words.Any(w => Voice.Any(stem => Word(w, stem)));
    }

    internal bool Valid() => new[] { Stop, Send, Voice, Allow, Deny }.All(list => list is { Length: > 0 and <= 48 } &&
        list.All(s => s is { Length: > 0 and <= 32 } && !s.Any(char.IsControl) && s.Count(c => c == ' ') <= 1 &&
            s == s.ToLowerInvariant() && s.TrimEnd('*').Length >= 2 && !s.TrimEnd('*').Contains('*')));
}

// Counts how long an app stayed in front with nothing recognised in it.
internal sealed class Sight(long limit = 600_000)
{
    private long last, total;
    private bool front, told;

    // True once, when the limit is reached. One recognised control starts the count again.
    public bool Observe(bool seen, bool foreground, long now)
    {
        if (seen) { total = 0; told = front = false; return false; }
        if (foreground && front) total += Math.Min(now - last, 3000);
        front = foreground;
        last = now;
        if (told || total < limit) return false;
        return told = true;
    }
}

// Asked: one way to answer came up alone, above the message box, while a reply was under way.
internal readonly record struct Signals(bool Composer, bool Ready, bool Running, bool Approval, string? Label, bool Asked = false);

// Finds the message boxes of a chat or agent screen and watches the buttons around
// them. One instance per watched window. It keeps positions and flags, no text.
internal sealed class Composer(Families families)
{
    private sealed class Box
    {
        public double Left, Right, Top, Bottom;
        public (double L, double T, double R, double B)? Anchor; // idle button, relative to the edit's bottom right corner
        public bool Qualified, Slot, Seen;
    }
    private readonly List<Box> boxes = [];
    private int known; // answers that were already on screen before the reply began

    public void Reset() { boxes.Clear(); known = 0; }

    // The toolbar of a message box sits inside it or just below it. A status bar
    // at the bottom of the window is further away.
    private static bool Around(Control box, Control b) => b.Top >= box.Top - 12 && b.Bottom <= box.Bottom + 64 &&
        b.Right >= box.Left - 56 && b.Left <= box.Right + 120;

    private static bool Overlaps((double L, double T, double R, double B) a, (double L, double T, double R, double B) b)
    {
        double w = Math.Min(a.R, b.R) - Math.Max(a.L, b.L), h = Math.Min(a.B, b.B) - Math.Max(a.T, b.T);
        if (w <= 0 || h <= 0) return false;
        double smaller = Math.Min((a.R - a.L) * (a.B - a.T), (b.R - b.L) * (b.B - b.T));
        return smaller > 0 && w * h >= 0.5 * smaller;
    }

    // Two answers next to each other, or one under the other.
    private static bool Together(Control a, Control b) =>
        Math.Abs((a.Top + a.Bottom) / 2 - (b.Top + b.Bottom) / 2) <= 16 &&
            Math.Max(a.Left, b.Left) - Math.Min(a.Right, b.Right) <= 420 ||
        Math.Abs(a.Left - b.Left) <= 16 && Math.Max(a.Top, b.Top) - Math.Min(a.Bottom, b.Bottom) <= 24;

    // turn: the caller has seen this reply begin and has not seen it end.
    public Signals Observe(IReadOnlyList<Control> frame, bool turn = false)
    {
        var buttons = frame.Where(c => c.Button && c.Sized).ToArray();
        bool Idle(Control c) => families.IsSend(c.Name) || families.IsVoice(c.Name);
        foreach (var box in boxes) box.Seen = false;
        bool ready = false, named = false, placed = false;
        int fields = 0;
        foreach (var e in frame)
        {
            // A message box is a short edit field. A code editor or a document is not.
            if (!e.Edit || !e.Sized || e.Height > 320 || e.Width < 120 || ++fields > 16) continue;
            var around = buttons.Where(c => Around(e, c)).ToArray();
            var idle = around.Where(Idle).ToArray();
            var box = boxes.FirstOrDefault(b => !b.Seen && Math.Abs(b.Left - e.Left) <= 8 && Math.Abs(b.Right - e.Right) <= 8);
            if (box == null)
            {
                // Only a field with a send or voice button beside it sends messages.
                if (idle.Length == 0 || !e.Enabled || boxes.Count >= 8) continue;
                boxes.Add(box = new Box());
            }
            box.Seen = true;
            box.Left = e.Left;
            box.Right = e.Right;
            box.Top = e.Top;
            box.Bottom = e.Bottom;
            (double, double, double, double) Relative(Control c) => (c.Left - e.Right, c.Top - e.Bottom, c.Right - e.Right, c.Bottom - e.Bottom);
            // The send (or voice) button has one place. When a different, enabled button
            // sits exactly there, it is a stop button, whatever its name is or is not.
            bool Taken((double, double, double, double) spot, bool enabled) =>
                around.Any(c => (c.Enabled || !enabled) && !Idle(c) && Overlaps(Relative(c), spot));
            if (idle.Length > 0)
            {
                box.Qualified = true;
                var place = Relative(idle.OrderBy(c => c.Right).ThenBy(c => c.Bottom).Last());
                if (box.Anchor is not { } known || Overlaps(place, known)) { box.Anchor = place; box.Slot = false; }
                // A stop button can be disabled for a moment when it first appears.
                else if (Taken(known, false)) box.Slot = Taken(known, true);
                else { box.Anchor = place; box.Slot = false; } // the toolbar was rearranged
            }
            else box.Slot = box.Anchor is { } known && Taken(known, true);

            bool stop = box.Qualified && around.Any(c => families.IsStop(c.Name));
            named |= stop;
            placed |= box.Slot;
            ready |= idle.Length > 0 && !stop && !box.Slot;
        }
        boxes.RemoveAll(b => !b.Seen);

        // An answer belongs to the conversation, which is the column of a message
        // box. The list of older conversations beside it can hold any words.
        var columns = boxes.Where(b => b.Qualified).ToArray();
        bool Column(Box b, Control c) => c.Left >= b.Left - 56 && c.Right <= b.Right + 120;
        bool Inside(Control c) => columns.Length == 0 || columns.Any(b => Column(b, c));
        var allows = buttons.Where(c => c.Enabled && Inside(c) && families.IsAllow(c.Name)).ToArray();
        // "Deny" beside "Allow once", or "Allow once" beside "Always allow", is a
        // question to the user whatever the exact words are.
        bool approval = allows.Any(a => buttons.Any(d => d.Enabled && !d.Equals(a) && Inside(d) && Together(a, d) &&
            (families.IsDeny(d.Name) || families.IsAllow(d.Name))));
        // An app can show one such button and call the other answer anything. One
        // alone counts only just above the message box, and only when it was not
        // there before the reply began: a banner that is always on screen asks nothing.
        bool running = named || placed;
        int near = allows.Count(c => columns.Any(b => Column(b, c) && c.Top <= b.Bottom && b.Top - c.Bottom <= 520));
        // A button that left and comes back is a new question.
        known = !turn && !running ? near : Math.Min(known, near);
        bool asked = (turn || running) && near > known;

        if (running) return new(true, false, true, approval, named ? "Behavior stop" : "Behavior slot", asked);
        if (ready) return new(true, true, false, approval, "Behavior composer", asked);
        return new(boxes.Count > 0, false, false, approval, null, asked);
    }
}
