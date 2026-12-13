using Alektor.Sensor;

var p = Profiles.Load();
int checks = 0;
void Check(bool ok)
{
    checks++;
    if (!ok) throw new Exception($"Native classification check {checks} failed");
}

foreach (var app in p.Apps)
{
    var status = new Evidence(p, app, false);
    status.Include(true, "Send");
    Check(status.State == "ready");
    status.Include(true, "Διακοπή");
    Check(status.State == "running");
    status.Include(true, "Να επιτρέπεται");
    Check(status.State == "running");
    status.Include(true, "Άρνηση");
    Check(status.State == "approval");
    var stopped = new Evidence(p, app, true);
    stopped.Include(true, "Αποστολή");
    Check(stopped.State == "cancelled");
    var error = new Evidence(p, app, false);
    error.Include(true, "Retry");
    Check(error.State == "failed");
    var task = new Evidence(p, app, false);
    task.Include(false, "Waiting for input");
    Check(task.State == "approval");
    var text = new Evidence(p, app, false);
    text.Include(false, "Stop");
    Check(text.State == "unknown");
}
Check(p.FromToast("Alektor.Notify") == null);
Check(p.FromToast("Unrelated.Claude") == null);
Check(p.FromToast("Claude_pzs8sxrjxfjjc!Claude")?.Id == "Claude");
Check(Evidence.Toast(p, ["untrusted", "Η εργασία ολοκληρώθηκε."]) == "done");
Check(Evidence.Toast(p, ["approval required!"]) == "approval");
Check(Evidence.Toast(p, ["Please approve the last response"]) == "unclassified");
Check(Evidence.Toast(p, ["Response ready", "Waiting for input"]) == "approval");
using var resource = typeof(Profiles).Assembly.GetManifestResourceStream("Alektor.Sensor.profiles.json")!;
using var reader = new StreamReader(resource);
string json = reader.ReadToEnd();
MemoryStream Data(string s) => new(System.Text.Encoding.UTF8.GetBytes(s));
Check(p.Update(Data(json.Replace("Stop generating", "Stop reply"))).Stop.Contains("Stop reply"));
foreach (var invalid in new[] {
    json.Replace("Claude_pzs8sxrjxfjjc!Claude", "Unrelated.App"),
    json.Replace("\"Apps\":", "\"Script\":\"ignored\",\"Apps\":"),
    json.Replace("\"chat\"", "\"code\""), new string('x', 32769) })
{
    try { p.Update(Data(invalid)); Check(false); }
    catch (Exception e) when (e is System.Text.Json.JsonException or InvalidDataException) { Check(true); }
}
Console.WriteLine($"{checks} profile and classification checks passed.");
