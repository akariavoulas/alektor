using Alektor.Sensor;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

internal static class AgentChecks
{
    // Keep the original Claude checks and their fixtures independent.
    [ModuleInitializer]
    public static void CheckCatalog()
    {
        var c = AgentCatalog.Current;
        var rules = Profiles.Load();
        int n = 0;
        void Check(bool ok, string description)
        {
            n++;
            if (!ok) throw new Exception($"Catalog check {n} failed: {description}");
        }
        foreach (var a in c.Agents)
        {
            foreach (var process in a.Processes)
                Check(c.Desktop(process.ToUpperInvariant()) == a, process);
            foreach (var site in a.Sites)
            {
                Check(c.Route("https://" + site + "/private?secret#message") == a, site);
                Check(c.Route(site + "/") == a, site);
            }
            AgentEvidence Snapshot(params string[] buttons)
            {
                var e = new AgentEvidence(rules, a);
                foreach (var button in buttons) e.Include(true, button, id: "private id");
                e.Include(false, "private text");
                e.Include(true, "secret answer");
                Check(!e.Controls.Contains("private") && !e.Controls.Contains("secret"), a.Id);
                return e;
            }
            foreach (bool el in new[] { false, true })
            {
                string Label(string[] profile, string[] shared) =>
                    profile.Concat(shared).First(s => s.Any(ch => ch >= 0x370 && ch <= 0x3ff) == el);
                string stop = Label(a.Stop, c.Stop);
                string send = Label(a.Send, c.Send);
                string allow = Label(a.Approve, c.Approve);
                var turn = new AgentTurn();
                string Step(long now, params string[] labels) => turn.Update(Snapshot(labels), now, a.Generic);
                Check(Step(0, send) == "ready", a.Id);
                Check(Step(100, stop) == "running", a.Id);
                Check(Step(200, send) == "settling", a.Id);
                Check(Step(1300, stop) == "running", "pause");
                Check(Step(1600, send) == "settling", a.Id);
                Check(Step(3500, send) == "settling", a.Id);
                Check(Step(3600, send) == "complete", a.Id);
                Check(Step(3800, stop) == "running", a.Id);
                Check(Step(4100, allow) == (a.Generic ? "unknown" : "approval"), a.Id);
                Check(Step(4700, allow) == (a.Generic ? "unknown" : "approval"), a.Id);
                Check(Step(4800, stop) == "running", a.Id);
                Check(turn.Update(Snapshot(stop), 5000, a.Generic, true) == "cancelled", a.Id);
                Check(Step(5400, stop) == "cancelled", a.Id);
                Check(Step(8000, send) == "ready", a.Id);
                Check(Step(8300, stop) == "running", a.Id);
                var cancelled = Snapshot();
                cancelled.Include(false, el ? "Ακυρώθηκε" : "Cancelled");
                Check(turn.Update(cancelled, 8700, a.Generic) == "cancelled", a.Id);
                if (a.Generic) continue;
                Check(Step(9100, allow) == "unknown", "ignore old approval");
                Check(Step(9600, allow, stop) == "running", "old approval during turn");
                Check(Step(10000, el ? "Επανάληψη" : "Retry") == "settling", a.Id);
                Check(Step(12100) == "complete", "disabled composer");
                Check(Step(12500, stop) == "running", a.Id);
                var failed = Snapshot();
                failed.Include(false, el ? "Αποτυχία εργασίας" : "Task failed");
                Check(turn.Update(failed, 12800, false) == "failed", a.Id);
                foreach (var label in a.Stop.Concat(c.Stop)) Check(Snapshot(label).Running, label);
                foreach (var label in a.Send.Concat(c.Send)) Check(Snapshot(label).Ready, label);
                foreach (var label in a.Approve.Concat(c.Approve)) Check(Snapshot(label).Approval, label);
            }
        }
        foreach (var (family, id) in c.Packages)
        {
            Check(c.Desktop("ApplicationFrameHost", family)?.Id == id, family);
            Check(c.Desktop("unknown", null, family + "!App")?.Id == id, family);
            Check(c.Desktop("unknown", null, family + ".extra!App") == null, family);
        }
        Check(c.Desktop("Chrome_WidgetWin_1") == null, "never trust class");
        Check(c.Desktop("unknown", null, "OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0!ChatGPT")?.Id == "ChatGPT", "store");
        var chat = new AgentEvidence(rules, c.Desktop("chatgpt")!);
        chat.Include(true, "Νέα συνομιλία");
        chat.Include(true, "Διαθέσιμη ενημέρωση εφαρμογής");
        chat.Include(true, "Πολύ υψηλό");
        Check(!chat.Ready && !chat.Running && !chat.Approval, "navigation, update and model are not task evidence");
        chat.Include(true, "Φωνητική λειτουργία");
        Check(chat.Ready && !chat.Controls.Contains("Πολύ υψηλό"), "empty composer");
        chat.Include(true, null, id: "stop-button");
        Check(chat.Running, "icon-only Stop");
        var composer = new AgentEvidence(rules, c.Desktop("chatgpt")!);
        composer.EmptyComposer();
        Check(composer.Ready && composer.Controls == "Edit ChatGPT", "empty composer signal");
        Check(c.Route("chatgpt.com", "https://chatgpt.com/local/id")?.Id == "Codex", "short address");
        Check(c.Route(null, "https://gemini.google.com/app")?.Id == "Gemini", "installed web app");
        Check(c.Route("chatgpt.com", "https://example.org") == null, "pending navigation");
        foreach (var key in c.Browsers.Keys) Check(c.Browser(key.ToUpperInvariant()) == c.Browsers[key], key);
        Check(c.Route("https://chatgpt.com/local/abc")?.Id == "Codex", "local");
        Check(c.Route("https://chatgpt.com/codex/tasks/abc")?.Id == "Codex", "codex");
        Check(c.Route("chatgpt.com/locality")?.Id == "ChatGPT", "path boundary");
        Check(c.Route("chatgpt.com/c/abc?x=/codex")?.Id == "ChatGPT", "query");
        foreach (var url in new[] { "https://x.com/home", "github.com/copilot-mirror", "chatgpt.com.example.org", "foo.claude.ai" })
            Check(c.Route(url) == c.Other, url);
        foreach (var url in new[] { "http://chatgpt.com", "https://user@chatgpt.com", "chatgpt.com:444", "file:///test", "private text" })
            Check(c.Route(url) == null, url);
        var other = new AgentEvidence(rules, c.Other);
        foreach (var label in new[] { "Stop", "Διακοπή", "Cancel", "Approve", "Confirm" }) other.Include(true, label);
        Check(!other.Running && !other.Approval, "unrelated app");
        var generic = new AgentTurn();
        other.Include(true, "Stop response");
        Check(generic.Update(other, 0, true) == "running", "specific stop");
        Check(generic.Update(new AgentEvidence(rules, c.Other), 3000, true) == "unknown", "missing send");
        Check(generic.Update(new AgentEvidence(rules, c.Other), 6000, true) == "unknown", "missing send");
        string data = JsonSerializer.Serialize(c);
        foreach (string invalid in new[] { data.Replace("\"chat\"", "\"exec\""), data.Insert(1, "\"Script\":\"ignored\","),
            data.Replace("\"chatgpt.com\"", "\"*.chatgpt.com\"") })
        {
            try { AgentCatalog.Read(new MemoryStream(Encoding.UTF8.GetBytes(invalid))); Check(false, "accepted invalid"); }
            catch (Exception ex) when (ex is InvalidDataException or JsonException) { Check(true, "invalid rejected"); }
        }
        Console.WriteLine($"{n} agent catalog checks passed for {c.Agents.Length} profiles");
    }
}
