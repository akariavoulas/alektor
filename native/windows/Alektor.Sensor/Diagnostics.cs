namespace Alektor.Sensor;

internal sealed class Diagnostics : Form
{
    readonly Label connection = new() { AutoSize = true, Padding = new Padding(4), Text = "Broker / Σύνδεση — …" };
    readonly Label permission = new() { AutoSize = true, Padding = new Padding(4, 10, 4, 4) };
    readonly ListView apps = Table("App / Εφαρμογή", "UI Automation / Κατάσταση");
    readonly ListView events = Table("Time / Ώρα", "App / Εφαρμογή", "Event / Συμβάν", "Source / Πηγή", "Matched controls / Στοιχεία");
    readonly Dictionary<string, ListViewItem> rows = [];
    readonly Dictionary<(string App, long Window), (string State, string? Controls)> states = [];
    readonly Profiles profiles;
    public event Action? RetryListener;
    public int Mask { get; private set; }
    public bool EnabledFor(string app) => profiles.Apps.Any(a => a.Id == app && (Mask & (a.Channel == "chat" ? 1 : 2)) != 0);

    public Diagnostics(Profiles profiles)
    {
        this.profiles = profiles;
        Text = "Alektor • Sensor Diagnostics / Έλεγχος αισθητήρα";
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(800, 570);
        Size = new Size(1100, 620);
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 5, Padding = new Padding(12) };
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.Absolute, 190));
        layout.RowStyles.Add(new(SizeType.Percent, 100));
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
        foreach (var app in profiles.Apps) rows[app.Id] = apps.Items.Add(new ListViewItem([app.Id, "—"]));
        SetMask(0);
        FormClosing += (_, e) => { if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); } };
    }

    static ListView Table(params string[] labels)
    {
        var list = new ListView { View = View.Details, Dock = DockStyle.Fill, FullRowSelect = true, ShowItemToolTips = true };
        foreach (var label in labels) list.Columns.Add(label,
            labels.Length == 2 ? (label == labels[0] ? 180 : 520) : label == labels[2] ? 230 : label == labels[4] ? 415 : 120);
        return list;
    }

    static string LabelFor(string state) => state switch {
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
        foreach (var app in profiles.Apps) UpdateRow(app.Id);
    }

    void UpdateRow(string app)
    {
        var current = states.Where(p => p.Key.App == app).Select(p => LabelFor(p.Value.State)).Distinct().ToArray();
        rows[app].SubItems[1].Text = !EnabledFor(app) ? "OFF / Ανενεργό" :
            current.Length == 0 ? "Searching / Αναζήτηση" : string.Join(", ", current);
    }

    public void Observe(Observation item)
    {
        if (item.Window != 0)
        {
            var key = (item.App, item.Window);
            var row = (item.State, item.Controls);
            if (states.GetValueOrDefault(key) == row && item.Source != "uia5") return;
            if (item.State == "lost") states.Remove(key);
            else states[key] = row;
            UpdateRow(item.App);
            if (item.Controls != null)
            {
                // Only canonical matches from Evidence, on transitions, local to this computer.
                try
                {
                    var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                        ".alektor", "alektor.log");
                    File.AppendAllText(path, $"{DateTime.UtcNow:O} [-] sensor {item.Source} Claude {item.State} {item.Controls}{Environment.NewLine}");
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
        Add(item.App, item.State, item.Source, item.Controls);
    }
    public void Delivered(string[] data)
    {
        if (data.Length != 4 || data[3] is not ("hook" or "mcp" or "uia" or "uia5" or "toast")) return;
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
