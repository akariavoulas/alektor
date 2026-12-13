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
        var profiles = LoadProfiles();
        using var view = new Diagnostics(profiles);
        var context = new ApplicationContext();
        _ = view.Handle;
        void Output(object data) => Console.WriteLine(JsonSerializer.Serialize(data));
        void Report(Observation item) => view.BeginInvoke(() => {
            if (!view.EnabledFor(item.App)) return;
            view.Observe(item);
            Output(item);
        });
        var watcher = new AutomationWatcher(profiles, Report);
        var notifications = new Notifications(profiles, view.Permission, Report);
        var thread = new Thread(watcher.Run) { IsBackground = true };
        thread.SetApartmentState(ApartmentState.MTA);
        thread.Start();
        void Refresh()
        {
            watcher.Enable(view.Mask);
            notifications.Refresh((view.Mask & 1) != 0, (view.Mask & 2) != 0);
            if (Environment.TickCount64 - Interlocked.Read(ref watcher.Heartbeat) < 20000)
                Output(new { Status = view.Status });
        }
        using var timer = new System.Windows.Forms.Timer { Interval = 3000 };
        timer.Tick += (_, _) => Refresh();
        timer.Start();
        _ = Task.Run(() => {
            using var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
            while (input.ReadLine() is { } line)
            {
                view.BeginInvoke(() => {
                    if (line == "show") { view.Show(); view.WindowState = FormWindowState.Normal; view.Activate(); }
                    else if (line is "0" or "1" or "2" or "3") { view.SetMask(int.Parse(line)); Refresh(); }
                    else if (line.StartsWith("event ")) view.Delivered(line.Split(' '));
                });
            }
            view.BeginInvoke(context.ExitThread);
        });
        Application.Run(context);
    }
}
