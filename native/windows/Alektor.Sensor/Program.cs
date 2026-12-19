using Windows.ApplicationModel;
using System.Text;
using System.Text.Json;

namespace Alektor.Sensor;

internal static class Program
{
    private static Profiles LoadProfiles()
    {
        var defaults = Profiles.Load();
        try
        {
            var package = Package.Current;
            if (package.Id.Name != "Alektor.Sensor" || package.SignatureKind == PackageSignatureKind.None ||
                package.IsDevelopmentMode || !package.Status.VerifyIsOK()) return defaults;
            // Accept only the protected, OS-verified MSIX location. Never load a
            // profile from the writable external location or the working directory.
            var path = package.InstalledLocation.Path;
            if (!string.Equals(Path.GetFileName(path), package.Id.FullName, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(Directory.GetParent(path)?.Name, "WindowsApps", StringComparison.OrdinalIgnoreCase))
                return defaults;
            using var stream = File.OpenRead(Path.Combine(path, "profiles.json"));
            return defaults.Update(stream);
        }
        catch { return defaults; }
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length > 0 && args[0] == BrowserBridge.Origin)
        {
            BrowserBridge.Run().GetAwaiter().GetResult();
            return;
        }
        if (args is ["--repair-shortcut"])
        {
            // Fixed per-user destination, no user-supplied path or shell command.
            try
            {
                string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                Environment.ExitCode = programs.Length > 0 &&
                    AlektorShortcut.Check(Path.Combine(programs, "Alektor.lnk"), true) ? 0 : 1;
            }
            catch (Exception ex) { Environment.ExitCode = ex.HResult == 0 ? 1 : ex.HResult; }
            return;
        }
        ApplicationConfiguration.Initialize();
        if (args is ["--consent"])
        {
            using var prompt = new Form { Text = "Alektor", Width = 510, Height = 225,
                StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false };
            var allow = new Button { Dock = DockStyle.Bottom, Text = "Continue / Συνέχεια", Height = 40 };
            prompt.Controls.Add(new Label { Dock = DockStyle.Fill, Padding = new Padding(12),
                Text = "Windows will ask for notification access. This covers all apps. Alektor checks supported apps locally and discards text. If denied, window monitoring still works.\n\nΤα Windows θα ζητήσουν πρόσβαση σε όλες τις ειδοποιήσεις. Το Alektor ελέγχει τοπικά τις υποστηριζόμενες εφαρμογές και απορρίπτει το κείμενο. Χωρίς άδεια λειτουργεί ο έλεγχος παραθύρων." });
            prompt.Controls.Add(allow);
            allow.Click += async (_, _) => {
                allow.Enabled = false;
                string result = await Notifications.Request();
                if (result != "Allowed") MessageBox.Show(prompt,
                    "Notification access / Πρόσβαση στις ειδοποιήσεις — " + result +
                    "\nWindow monitoring remains available. / Ο έλεγχος παραθύρων παραμένει διαθέσιμος.");
                prompt.Close();
            };
            Application.Run(prompt);
            return;
        }
        if (args is not ["--watch"]) return;
        Console.SetOut(TextWriter.Synchronized(new StreamWriter(Console.OpenStandardOutput(),
            new UTF8Encoding(false)) { AutoFlush = true }));
        var profiles = Labels.Apply(LoadProfiles());
        using var view = new Diagnostics(profiles);
        var context = new ApplicationContext();
        _ = view.Handle;
        void Output(object data) => Console.WriteLine(JsonSerializer.Serialize(data));
        // "builtin", "file" or "rejected": which button names this run works with.
        _ = AgentCatalog.Current;
        Output(new { Status = "labels", Code = Labels.Source });
        void Report(Observation item) => view.BeginInvoke(() => {
            if (!view.EnabledFor(item.App)) return;
            view.Observe(item);
            if (item.App != "Browser" && item.State is not ("found" or "hidden" or "unavailable" or "nodocument"))
                Output(item);
        });
        var watcher = new AutomationWatcher(profiles, Report);
        var notifications = new Notifications(profiles, Report);
        var thread = new Thread(() => {
            try { watcher.Run(); }
            catch (Exception ex)
            {
                Output(new { Status = "uia-error", Code = $"0x{ex.HResult:X8}" });
                Environment.ExitCode = 2;
                view.BeginInvoke(context.ExitThread);
            }
        }) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start();
        bool configured = false;
        void Refresh()
        {
            // A timer tick alone cannot establish that the broker's input arrived.
            if (!configured) return;
            watcher.Enable(view.Mask);
            notifications.Refresh((view.Mask & 1) != 0, (view.Mask & 2) != 0);
            view.Permission(notifications.Status, notifications.ErrorCode, notifications.Operation, notifications.Permission);
            if (Environment.TickCount64 - Interlocked.Read(ref watcher.Heartbeat) < 20000)
                Output(new { notifications.Status, notifications.Permission, notifications.Operation, Code = notifications.ErrorCode });
        }
        view.RetryListener += () => { notifications.Retry(); Refresh(); };
        using var timer = new System.Windows.Forms.Timer { Interval = 3000 };
        timer.Tick += (_, _) => Refresh();
        timer.Start();
        _ = Task.Run(() => {
            try
            {
                using var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
                while (input.ReadLine() is { } line)
                {
                    view.BeginInvoke(() => {
                        if (line == "show")
                        {
                            view.Show();
                            view.WindowState = FormWindowState.Normal;
                            view.Activate();
                            Output(new { Status = "shown" });
                        }
                        else if (line is "0" or "1" or "2" or "3")
                        {
                            view.SetMask(int.Parse(line));
                            configured = true;
                            Refresh();
                        }
                        else if (line == "pipe-ready" || line.StartsWith("pipe-error ")) view.Connection(line);
                        else if (line.StartsWith("browser ")) view.Extension(line.Split(' '));
                        else if (line.StartsWith("hook ")) view.Hook(line.Split(' '));
                        else if (line.StartsWith("event ")) view.Delivered(line.Split(' '));
                    });
                }
            }
            catch (IOException) { Environment.ExitCode = 3; }
            try { Output(new { Status = "input-closed" }); } catch (IOException) { }
            view.BeginInvoke(context.ExitThread);
        });
        Application.Run(context);
    }
}
