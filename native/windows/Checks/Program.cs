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
    Check(error.State == (app.Id == "Claude" ? "unknown" : "failed"));
    var task = new Evidence(p, app, false);
    task.Include(false, "Waiting for input");
    Check(task.State == "approval");
    var text = new Evidence(p, app, false);
    text.Include(false, "Stop");
    Check(text.State == "unknown");
}
Evidence Claude(string? button = null, string? status = null, bool interrupted = false)
{
    var e = new Evidence(p, p.Apps[0], interrupted);
    if (button != null) e.Include(true, button);
    if (status != null) e.Include(false, status);
    return e;
}

// Windows 11 trace: an idle conversation has a Retry action. Another turn
// transitions directly to Retry or temporarily exposes no recognized controls.
foreach (string retry in new[] { "Retry", "Try again", "Επανάληψη", "Δοκιμάστε ξανά" })
{
    var reply = new ClaudeReply();
    Check(reply.Update(Claude(retry), 0) == "unknown");
    Check(reply.Update(Claude("Stop generating"), 100) == "running");
    Check(reply.Update(Claude(retry), 300) == "settling");
    Check(reply.Update(Claude(retry), 2200) == "settling");
    Check(reply.Update(Claude(retry), 2400) == "complete");
    Check(reply.Update(Claude("Διακοπή"), 5000) == "running");
    Check(reply.Update(Claude(), 6200) == "settling");
    Check(reply.Update(Claude(retry), 8500) == "complete");
}

var ambiguous = new ClaudeReply();
Check(ambiguous.Update(Claude(), 0) == "unknown");
Check(ambiguous.Update(Claude(), 3000) == "unknown");
Check(ambiguous.Update(Claude("Stop"), 5000) == "running");
Check(ambiguous.Update(Claude(), 5300) == "settling");
Check(ambiguous.Update(Claude("Stop"), 6500) == "running");
Check(ambiguous.Update(Claude(), 7300) == "settling");
Check(ambiguous.Update(Claude(), 9100) == "settling");
Check(ambiguous.Update(Claude(), 9600) == "complete");
var disabled = Claude("Retry");
disabled.Include(true, "Αποστολή", "send-button", false);
disabled.Include(true, "my private prompt", "secret");
disabled.Include(true, "STOP GENERATING…", "conversation-1234");
Check(disabled.Controls.Contains("Button Αποστολή id=send-button disabled"));
Check(disabled.Controls.Contains("Button Stop generating id=other"));
Check(!disabled.Controls.Contains("private") && !disabled.Controls.Contains("secret") && !disabled.Controls.Contains("1234"));
var observation = new Observation("Claude", "running") { Controls = disabled.Controls };
string wire = System.Text.Json.JsonSerializer.Serialize(observation);
Check(!wire.Contains("Controls") && !wire.Contains("send-button") && !wire.Contains("private"));
Check(wire.Contains("\"App\":\"Claude\"") && wire.Contains("\"State\":\"running\""));
var composer = Claude("Retry");
composer.Include(true, "Send message", "send-button", false);
Check(composer.State == "ready");

foreach (var failure in new[] { "Something went wrong", "Task failed", "Αποτυχία απάντησης" })
{
    var reply = new ClaudeReply();
    Check(reply.Update(Claude(status: failure), 0) != "failed");
    Check(reply.Update(Claude("Stop"), 100) == "running");
    Check(reply.Update(Claude("Retry", failure), 500) == "settling"); // stale status from before this turn
    Check(reply.Update(Claude("Retry", failure), 2800) == "complete");
    reply = new ClaudeReply();
    Check(reply.Update(Claude("Stop"), 0) == "running");
    Check(reply.Update(Claude("Retry"), 1000) == "settling");
    Check(reply.Update(Claude("Retry", failure), 2000) == "failed");
    Check(reply.Update(Claude("Send"), 6200) != "complete");
}
var twoErrors = new ClaudeReply();
Check(twoErrors.Update(Claude("Stop", "Task failed"), 0) == "running");
var nextError = Claude("Retry", "Task failed");
nextError.Include(false, "Task failed");
Check(twoErrors.Update(nextError, 1000) == "failed");
var cancel = new ClaudeReply();
Check(cancel.Update(Claude("Stop"), 100) == "running");
Check(cancel.Update(Claude("Stop", interrupted: true), 200) == "cancelled");
Check(cancel.Update(Claude("Stop"), 500) == "cancelled");
Check(cancel.Update(Claude("Retry"), 1000) == "unknown");
Check(cancel.Update(Claude("Retry"), 4000) == "unknown");
Check(cancel.Update(Claude("Stop"), 4500) == "running");
Check(cancel.Update(Claude(status: "Διακόπηκε"), 5000) == "cancelled");
Check(cancel.Update(Claude("Send"), 8000) == "ready");
Check(cancel.Update(Claude("Stop"), 9000) == "running");
Check(cancel.Update(Claude(status: "Waiting for input"), 9200) == "approval");
Check(cancel.Update(Claude("Retry"), 11600) == "unknown");
Check(cancel.Update(Claude("Stop"), 12000) == "running");
Check(cancel.Update(Claude(), 12300, minimized: true) == "unknown");
Check(cancel.Update(Claude(), 16000, minimized: true) == "unknown");
Check(cancel.Update(Claude("Retry"), 26000) == "unknown");

var policy = new ListenerPolicy();
Check(policy.Due(0));
policy.Failed(0);
Check(!policy.Due(5999) && policy.Due(6000));
policy.Failed(6000);
Check(!policy.Due(20999) && policy.Due(21000));
policy.Failed(21000);
Check(!policy.Due(80999) && policy.Due(81000));
policy.Failed(81000);
Check(policy.Paused && !policy.Due(81000 + ListenerPolicy.Slow - 1) && policy.Due(81000 + ListenerPolicy.Slow));
policy.Failed(681000);
Check(policy.Paused && !policy.Due(681000 + ListenerPolicy.Slow - 1) && policy.Due(681000 + ListenerPolicy.Slow));
policy.SnapshotSucceeded();
Check(!policy.Paused && policy.Due(681001));
policy = new();
policy.Failed(100);
policy.SnapshotSucceeded();
Check(policy.Due(6200) && !policy.Paused);
var now = DateTimeOffset.UtcNow;
var history = new FreshNotifications(now.AddMinutes(-1));
Check(!history.Accept(10, now.AddMinutes(-2), now));
Check(!history.Accept(11, now.AddSeconds(-20), now));
Check(history.Accept(12, now.AddSeconds(-2), now));
Check(!history.Accept(12, now.AddSeconds(-2), now.AddSeconds(3)));
Check(history.Accept(12, now.AddSeconds(-1), now)); // reused notification ID
Check(!new FreshNotifications(now).Accept(12, now.AddSeconds(-1), now));

Check(WebToast.Classify(p, "Chrome", ["chatgpt.com", "Codex task completed"], "1", 2)
    is { App: "Codex", State: "done", Process: "chrome" });
Check(WebToast.Classify(p, "MSEdge.Profile1", ["Η απάντηση είναι έτοιμη", "https://chatgpt.com"], "1", 1)
    is { App: "ChatGPT", State: "done" });
Check(WebToast.Classify(p, "Chrome", ["Codex", "chatgpt.com", "Απαιτείται έγκριση"], "2", 2)
    is { App: "Codex", State: "approval" });
Check(WebToast.Classify(p, "Chrome", ["chatgpt.com.attacker.test", "Task completed"], "2", 3) == null);
Check(WebToast.Classify(p, "Chrome", ["chatgpt.com", "Codex task completed"], "2", 1) == null);
Check(WebToast.Classify(p, "Alektor.Notify", ["chatgpt.com", "Task completed"], "2", 3) == null);
Check(WebToast.Classify(p, "Chrome", ["gemini.google.com", "Private text"], "2", 3)
    is { App: "Gemini", State: "unclassified" });
foreach (var agent in AgentCatalog.Current.Agents.Where(a => a.Sites.Length != 0))
{
    var turn = new AgentTurn();
    var stop = new AgentEvidence(p, agent) { Running = true };
    var send = new AgentEvidence(p, agent) { Ready = true };
    Check(turn.Update(stop, 0, false) == "running");
    turn.Suspend();
    Check(turn.Update(new(p, agent), 92000, false) == "unknown");
    Check(turn.Update(send, 94000, false) == "settling");
    Check(turn.Update(send, 96100, false) == "complete");
    Check(turn.Update(stop, 98000, false) == "running");
    turn.Suspend();
    Check(turn.Update(new(p, agent) { Approval = true }, 198000, false) == "approval");
    Check(turn.Update(new(p, agent) { Cancelled = true }, 198001, false) == "cancelled");
    Check(turn.Update(stop, 200000, false) == "running");
    turn.Suspend();
    Check(turn.Update(new(p, agent) { Approval = true }, 222000, false) == "approval");
    Check(turn.Update(send, 230000, false) != "complete" && turn.Pending);
    Check(turn.Update(new(p, agent) { Done = true }, 232000, false) == "settling" && turn.Pending);
    Check(turn.Update(new(p, agent) { Done = true }, 234200, false) == "complete" && !turn.Pending);
}
using (var frame = new MemoryStream())
using (var pipe = new MemoryStream())
{
    await BrowserBridge.Send(frame, """{"mask":3}""");
    frame.Position = 0;
    await BrowserBridge.Forward(frame, pipe);
    Check(System.Text.Encoding.UTF8.GetString(pipe.ToArray()) == "{\"mask\":3}\n");
    pipe.SetLength(0);
    await BrowserBridge.Forward(new MemoryStream([0xff, 0xff, 0, 0]), pipe);
    Check(pipe.Length == 0);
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
