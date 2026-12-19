namespace Alektor.Sensor;

internal sealed class Diagnostics : Form
{
    readonly Label connection = new() { AutoSize = true, Padding = new Padding(4), Text = "Broker / Σύνδεση — …" };
    readonly Label permission = new() { AutoSize = true, Padding = new Padding(4, 10, 4, 4) };
    readonly ListView apps = Table("Agent", "Source / Πηγή", "Live status / Κατάσταση");
    readonly ListView events = Table("Time / Ώρα", "App / Εφαρμογή", "Event / Συμβάν", "Source / Πηγή", "Matched controls / Στοιχεία");
    static readonly AgentCatalog catalog = AgentCatalog.Current;
    readonly Dictionary<(string App, string Source), ListViewItem> rows = [];
    readonly Dictionary<string, string> hooks = [];
    readonly Dictionary<(string App, string Source, long Window), (string State, string? Controls)> states = [];
    readonly Profiles profiles;
    public event Action? RetryListener;
    public int Mask { get; private set; }
    public bool EnabledFor(string app) => app == "Browser" ? Mask != 0 :
        catalog.Hooks.ContainsValue(app) ? (Mask & 2) != 0 :
        catalog.Agents.Any(a => a.Id == app && (Mask & a.Bit) != 0) ||
        profiles.Apps.Any(a => a.Id == app && (Mask & (a.Channel == "chat" ? 1 : 2)) != 0);

    public Diagnostics(Profiles profiles)
    {
        this.profiles = profiles;
        Text = "Alektor • Sensor Diagnostics / Έλεγχος αισθητήρα";
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(800, 570);
        Size = new Size(1160, 745);
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 6, Padding = new Padding(12) };
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.Absolute, 280));
        layout.RowStyles.Add(new(SizeType.Percent, 100));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.Controls.Add(connection);
        layout.Controls.Add(permission);
        layout.Controls.Add(apps);
        layout.Controls.Add(events);
        var bar = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Fill };
        var settings = new Button { AutoSize = true, Text = "Windows privacy settings / Ρυθμίσεις απορρήτου" };
        settings.Click += (_, _) => {
            try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(
                "ms-settings:privacy-notifications") { UseShellExecute = true }); } catch { }
        };
        var request = new Button { AutoSize = true, Text = "Request access / Αίτημα πρόσβασης" };
        request.Click += async (_, _) => { request.Enabled = false; Permission(await Notifications.Request()); request.Enabled = true; };
        var retry = new Button { AutoSize = true, Text = "Retry listener / Νέα προσπάθεια" };
        retry.Click += (_, _) => RetryListener?.Invoke();
        bar.Controls.AddRange([request, settings, retry]);
        layout.Controls.Add(bar);
        Controls.Add(layout);
        void Row(string id, string source, string? caption = null)
        {
            rows[(id, source)] = apps.Items.Add(new ListViewItem([caption ?? id, source, "—"]));
        }
        foreach (string id in new[] { "Claude", "Cowork" }) Row(id, "App");
        Row("Claude Code", "App", "Claude Code · Claude app");
        foreach (var a in catalog.Agents)
        {
            if (a.Processes.Length > 0 || a.Generic) Row(a.Id, "App", a.Id switch {
                "VS Code" => "VS Code · Copilot, Codex, Claude Code, Cline, Roo Code, Continue",
                "JetBrains" => "JetBrains · AI Assistant, Junie", _ => a.Id
            });
            if (a.Sites.Length > 0 || a.Generic) Row(a.Id, "Browser");
        }
        foreach (var id in catalog.Hooks.Values) Row(id, "Hook");
        foreach (var browser in catalog.Browsers.Values) Row("Browser", browser, browser);
        layout.Controls.Add(new Label { AutoSize = true, Text =
            "Hidden tabs need live controls, a site notification or the optional extension. / Κρυφές καρτέλες · χρειάζονται ενεργά στοιχεία, ειδοποίηση ή επέκταση." });
        SetMask(0);
        FormClosing += (_, e) => { if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); } };
    }

    static ListView Table(params string[] labels)
    {
        var list = new ListView { View = View.Details, Dock = DockStyle.Fill, FullRowSelect = true, ShowItemToolTips = true };
        foreach (var label in labels) list.Columns.Add(label,
            labels.Length == 3 ? (label == labels[0] ? 375 : label == labels[1] ? 140 : 555) : label == labels[2] ? 230 : label == labels[4] ? 395 : 150);
        return list;
    }

    static string LabelFor(string state) => state switch {
        "found" => "Window found / Βρέθηκε παράθυρο",
        "background" => "Waiting in background / Αναμονή στο παρασκήνιο",
        "hidden" => "Hidden or minimized / Κρυφό ή ελαχιστοποιημένο",
        "unavailable" => "UIA unavailable / Αδυναμία ανάγνωσης UIA",
        "noaddress" => "No active URL / Δεν φαίνεται διεύθυνση",
        "nodocument" => "No visible page / Δεν φαίνεται η σελίδα",
        "configured" => "Configured / Ρυθμίστηκε",
        "seen" => "Host contacted / Επικοινώνησε",
        "missing" => "Not detected / Δεν εντοπίστηκε",
        "identity" => "Missing package identity / Χωρίς ταυτότητα πακέτου",
        "error" => "Listener error / Σφάλμα ειδοποιήσεων",
        "fallback" => "UIA active, retry pending / Ενεργός έλεγχος παραθύρων, αναμονή",
        "paused" => "UIA only, listener paused / Μόνο έλεγχος παραθύρων, παύση",
        "polling" => "Checking recent notifications / Περιοδικός έλεγχος",
        "polled" => "New notification found / Βρέθηκε νέα ειδοποίηση",
        "Allowed" => "Allowed, idle / Άδεια, σε αδράνεια",
        "receiving" => "Live event received / Ελήφθη ζωντανή ειδοποίηση",
        "listening" => "Listening / Ενεργή σύνδεση",
        "Denied" => "Denied / Άρνηση", "Unspecified" => "Pending / Εκκρεμεί",
        "running" => "Running / Εκτελείται", "approval" => "Input / Έγκριση ή απάντηση",
        "cancelled" => "Cancelled / Ακύρωση", "failed" => "Failed / Αποτυχία",
        "settling" => "Confirming / Επιβεβαίωση",
        "ready" => "Ready / Έτοιμο", "complete" => "Completed status / Ολοκλήρωση",
        "done" => "Done / Ολοκληρώθηκε", "unknown" => "No controls / Χωρίς ενδείξεις",
        "unclassified" => "Unclassified / Άγνωστο", "lost" => "Lost / Χάθηκε",
        "blind" => "Cannot read this app / Δεν διαβάζεται η εφαρμογή",
        "idle" => "Idle / Αδράνεια", _ => "Error / Σφάλμα"
    };

    public void Connection(string line)
    {
        connection.Text = line == "pipe-ready"
            ? "Broker connected / Σύνδεση ενεργή"
            : "Broker pipe error / Σφάλμα σύνδεσης — " + line[11..];
    }

    public void Permission(string state, string? code = null, string? operation = null, string? access = null)
    {
        var detail = state is "fallback" or "paused" ? $" ({operation} {code})" : "";
        var allowed = access == "Allowed" && state != access ? "Allowed · " : "";
        permission.Text = "Windows notifications / Ειδοποιήσεις Windows — " + allowed + LabelFor(state) + detail;
    }
    public void SetMask(int mask)
    {
        Mask = mask;
        foreach (var key in states.Keys.Where(k => !EnabledFor(k.App)).ToArray()) states.Remove(key);
        foreach (var key in rows.Keys) UpdateRow(key.App, key.Source);
    }

    void UpdateRow(string app, string source)
    {
        if (!rows.TryGetValue((app, source), out var row)) return;
        var current = states.Where(p => p.Key.App == app && (p.Key.Source == source ||
                source == "Browser" && p.Key.Source != "App"))
            .Select(p => (source == "Browser" ? p.Key.Source + " · " : "") + LabelFor(p.Value.State))
            .Distinct().ToArray();
        row.SubItems[2].Text = !EnabledFor(app) ? "OFF / Ανενεργό" :
            source == "Hook" ? LabelFor(hooks.GetValueOrDefault(app, "missing")) :
            current.Length == 0 ? "Searching / Αναζήτηση" : string.Join(", ", current);
        row.ToolTipText = row.Text + " · " + row.SubItems[2].Text;
    }

    public void Hook(string[] data)
    {
        if (data.Length != 3 || !catalog.Hooks.TryGetValue(data[1], out var app) ||
            data[2] is not ("seen" or "missing" or "configured" or "failed")) return;
        hooks[app] = data[2];
        UpdateRow(app, "Hook");
    }

    public void Observe(Observation item)
    {
        string? browser = catalog.Browser(item.Process);
        string source = browser ?? "App";
        if (item.Window != 0)
        {
            var key = (item.App, source, item.Window);
            var row = (item.State, item.Controls);
            if (states.GetValueOrDefault(key) == row && item.Source != "uia5") return;
            if (item.State == "lost") states.Remove(key);
            else states[key] = row;
            UpdateRow(item.App, browser == null ? "App" : item.App == "Browser" ? browser : "Browser");
            if (browser != null && item.App != "Browser")
            {
                var window = ("Browser", source, item.Window);
                if (item.State == "lost") states.Remove(window);
                else states[window] = row;
                UpdateRow("Browser", source);
            }
            if (item.App == "Browser") return;
            if (item.Controls != null || item.State is "background" or "unavailable" or "hidden" or "nodocument")
            {
                // Only canonical matches from Evidence, on transitions, local to this computer.
                try
                {
                    var path = Environment.GetEnvironmentVariable("ALEKTOR_SENSOR_LOG") is { Length: > 0 } custom ? custom :
                        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".alektor", "alektor.log");
                    File.AppendAllText(path, $"{DateTime.UtcNow:O} [-] sensor {item.Source} {item.App}{(browser == null ? "" : " " + browser)} {item.State} {item.Controls}{Environment.NewLine}");
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
        Add(item.App, item.State, browser == null ? item.Source : item.Source + " · " + browser, item.Controls);
    }
    public void Extension(string[] data)
    {
        if (data.Length != 3 || catalog.Browser(data[1]) is not { } browser) return;
        var app = data[2].Replace('_', ' ');
        if (EnabledFor(app)) Add(app, "found", "Extension · " + browser);
    }
    public void Delivered(string[] data)
    {
        if (data.Length != 4 || data[3] is not ("hook" or "mcp" or "uia" or "uia5" or "toast" or "extension")) return;
        string app = data[1].Replace('_', ' ');
        if (EnabledFor(app)) Add(app, data[2], "✓ " + data[3]);
    }
    void Add(string app, string state, string source, string? matches = null)
    {
        events.Items.Insert(0, new ListViewItem([DateTime.Now.ToString("HH:mm:ss"), app, LabelFor(state), source, matches ?? ""])
            { ToolTipText = matches ?? "" });
        if (events.Items.Count > 100) events.Items.RemoveAt(100);
    }
}
