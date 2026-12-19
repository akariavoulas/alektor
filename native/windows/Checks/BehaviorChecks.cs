using Alektor.Sensor;
using System.Runtime.CompilerServices;
using System.Text.Json;

internal static class BehaviorChecks
{
    // Positions are the real ones of the Claude app and of the Claude Code panel in
    // VS Code, read on 19 December 2026. The names are what those apps show today
    // and what they could show after a rename.
    [ModuleInitializer]
    public static void CheckBehavior()
    {
        var rules = Profiles.Load();
        var f = rules.Families;
        int n = 0;
        void Check(bool ok, string description)
        {
            n++;
            if (!ok) throw new Exception($"Behavior check {n} failed: {description}");
        }

        foreach (var name in new[] { "Stop", "Stop response", "Stop task", "STOP GENERATING", "Interrupt", "Cancel request",
            "Stop (Escape)", "Διακοπή απάντησης", "Σταμάτημα", "Ακύρωση αιτήματος" }) Check(f.IsStop(name), name);
        foreach (var name in new[] { "Stopwatch", "Model: Stop", "Copy", "Nonstop mode", "Send message", "", null,
            "Stop words are a long list of very common words that search engines usually leave out" }) Check(!f.IsStop(name), name ?? "null");
        foreach (var name in new[] { "Send", "Send message", "Submit", "Send (Enter)", "Αποστολή μηνύματος", "Υποβολή" }) Check(f.IsSend(name), name);
        foreach (var name in new[] { "Resend code", "Message actions", "Add" }) Check(!f.IsSend(name), name);
        foreach (var name in new[] { "Dictate", "Use voice mode", "Voice dictation", "Talk to Claude", "Φωνητική λειτουργία", "Υπαγόρευση" }) Check(f.IsVoice(name), name);
        foreach (var name in new[] { "Read aloud", "Add files, connectors, and more", "Model: Fable 5.2 Medium" }) Check(!f.IsVoice(name), name);
        foreach (var name in new[] { "Allow", "Allow once", "Always allow", "Allow for this session", "Approve", "Yes", "Yes, proceed",
            "Continue", "Να επιτρέπεται", "Να επιτραπεί μία φορά", "Έγκριση", "Ναι" }) Check(f.IsAllow(name) && !f.IsDeny(name), name);
        foreach (var name in new[] { "Deny", "Don't allow", "Do not allow", "Reject", "No", "Not now", "Cancel", "Άρνηση",
            "Να μην επιτρέπεται", "Όχι", "Ακύρωση" }) Check(f.IsDeny(name) && !f.IsAllow(name), name);
        foreach (var name in new[] { "Accept", "Accept all", "Keep", "Undo", "Allowance report", "Retry" }) Check(!f.IsAllow(name) && !f.IsDeny(name), name);

        static Control B(string? name, double l, double t, double r, double b, bool on = true) => new(true, false, name, on, l, t, r, b);
        static Control E(double l, double t, double r, double b, bool on = true) => new(false, true, null, on, l, t, r, b);

        // The chat screen of the Claude app.
        var box = E(512, 929, 1318, 956);
        Control[] fixedChat = [B("Add files, connectors, and more", 467, 925, 503, 960), B("Dictate", 1327, 925, 1363, 960),
            B("Model: Fable 5.2 Medium", 1195, 980, 1348, 1010), B("Permission mode: Auto", 1352, 980, 1408, 1010),
            B("Retry", 600, 800, 630, 830), B("Search", 10, 107, 346, 148)];
        Control[] Chat(params Control[] extra) => [box, .. fixedChat, .. extra];
        var voice = B("Use voice mode", 1372, 925, 1408, 960);
        foreach (var stop in new[] { "Stop response", "Stop task", "Interrupt", "Διακοπή", "Pause reply", "", null })
        {
            var c = new Composer(f);
            string id = stop ?? "null";
            Check(c.Observe(Chat(voice)) is { Composer: true, Ready: true, Running: false, Label: "Behavior composer" }, "idle " + id);
            Check(c.Observe(Chat(B("Send message", 1372, 925, 1408, 960))) is { Ready: true, Running: false }, "typed " + id);
            Check(c.Observe(Chat(B(stop, 1372, 925, 1408, 960))) is { Running: true, Ready: false }, "running " + id);
            Check(c.Observe(Chat(B(stop, 1372, 925, 1408, 960), B("Scroll to bottom", 915, 845, 960, 890))) is { Running: true }, "still running " + id);
            // What the app shows for half a second when the reply ends.
            Check(c.Observe(Chat(B(null, 1372, 925, 1408, 960, false))) is { Running: false }, "ending " + id);
            Check(c.Observe(Chat(voice)) is { Ready: true, Running: false }, "idle again " + id);
            Check(c.Observe(Chat(B(stop, 1372, 925, 1408, 960))) is { Running: true }, "second turn " + id);
            Check(c.Observe([.. fixedChat]) is { Composer: false, Running: false, Ready: false }, "settings page " + id);
        }
        var late = new Composer(f);
        Check(late.Observe(Chat(B("", 1372, 925, 1408, 960))) is { Running: false, Composer: true }, "an unnamed button alone is no stop");
        var disabledSend = new Composer(f);
        Check(disabledSend.Observe(Chat(B("Send message", 1372, 925, 1408, 960, false))) is { Ready: true }, "send is disabled while the box is empty");
        Check(disabledSend.Observe(Chat(B("Stop response", 1372, 925, 1408, 960, false))) is { Running: true }, "a named stop counts before it is enabled");

        // The Claude Code panel in VS Code, with the status bar under it.
        var input = E(566, 862, 1415, 912);
        Control[] fixedCode = [B("Voice dictation", 1375, 868, 1409, 902), B("Add", 572, 919, 606, 952),
            B("Show command menu (/)", 607, 919, 641, 952), B("Auto", 1298, 919, 1371, 952),
            B("Stop sharing", 1751, 987, 1867, 1018), B("Cancel build", 53, 987, 135, 1018), B("Stop (Shift+F5)", 900, 50, 930, 78),
            E(60, 300, 500, 330), E(566, 100, 1900, 800)];
        var code = new Composer(f);
        Check(code.Observe([input, .. fixedCode, B("Send message", 1375, 919, 1409, 952)]) is { Ready: true, Running: false }, "panel idle");
        Check(code.Observe([input, .. fixedCode, B("Stop", 1375, 919, 1409, 952)]) is { Running: true, Label: "Behavior stop" }, "panel running");
        Check(code.Observe([input, .. fixedCode, B("Send message", 1375, 919, 1409, 952)]) is { Ready: true, Running: false }, "panel done");
        Check(code.Observe([input, .. fixedCode, B("⏹", 1375, 919, 1409, 952)]) is { Running: true, Label: "Behavior slot" }, "icon in the send place");
        var editor = new Composer(f);
        Check(editor.Observe([.. fixedCode]) is { Composer: false, Running: false, Ready: false }, "no message box, only an editor");

        // Two panels side by side: one answers, one waits.
        var two = new Composer(f);
        var second = E(100, 862, 500, 912);
        Control[] Both(string a, string b) => [input, second, .. fixedCode, B(a, 1375, 919, 1409, 952), B(b, 460, 919, 494, 952)];
        Check(two.Observe(Both("Send message", "Send")) is { Ready: true, Running: false }, "both idle");
        Check(two.Observe(Both("Send message", "Stop")) is { Running: true }, "one runs");
        Check(two.Observe(Both("Stop", "Send")) is { Running: true }, "the other runs");
        Check(two.Observe(Both("Send message", "Send")) is { Ready: true, Running: false }, "both idle again");

        var asks = new Composer(f);
        Check(asks.Observe(Chat(voice, B("Deny", 600, 700, 680, 732), B("Allow once", 700, 700, 800, 732))).Approval, "deny and allow in a row");
        Check(asks.Observe(Chat(voice, B("Allow once", 600, 700, 700, 732), B("Always allow", 720, 700, 840, 732))).Approval, "two ways to allow");
        Check(asks.Observe(Chat(voice, B("Yes", 600, 700, 900, 730), B("No", 600, 736, 900, 766))).Approval, "answers in a column");
        Check(!asks.Observe(Chat(voice, B("Allow", 600, 700, 680, 732))).Approval, "one button is no question");
        Check(!asks.Observe(Chat(voice, B("Accept", 600, 700, 680, 732), B("Reject", 700, 700, 800, 732))).Approval, "review bar");
        Check(!asks.Observe(Chat(voice, B("Allow", 600, 100, 680, 132), B("Deny", 700, 600, 800, 632))).Approval, "far apart");
        Check(!asks.Observe(Chat(voice, B("Deny", 600, 700, 680, 732, false), B("Allow once", 700, 700, 800, 732))).Approval, "disabled answer");
        // The list of older conversations holds any words. It is not the conversation.
        Check(!asks.Observe(Chat(voice, B("Yes or no", 10, 300, 346, 332), B("No sugar recipes", 10, 336, 346, 368))).Approval, "titles in the side list");

        // One button alone ("Allow for this session"), as the Claude app showed it on 16/12.
        var stopNow = B("Stop response", 1372, 925, 1408, 960);
        var session = B("Allow for this session", 1100, 840, 1300, 872);
        var one = new Composer(f);
        Check(one.Observe(Chat(voice)) is { Asked: false, Ready: true }, "idle before the question");
        Check(one.Observe(Chat(stopNow)) is { Asked: false, Running: true }, "reply under way");
        Check(one.Observe(Chat(stopNow, session)) is { Asked: true, Approval: false, Running: true }, "one answer beside the stop button");
        Check(one.Observe(Chat(B("Send message", 1372, 925, 1408, 960, false), session), true) is { Asked: true, Running: false }, "the stop button left, the question stays");
        Check(one.Observe(Chat(B("Send message", 1372, 925, 1408, 960, false), session)) is { Asked: false }, "told once");
        Check(one.Observe(Chat(stopNow)) is { Asked: false, Running: true }, "answered, the reply goes on");
        Check(one.Observe(Chat(stopNow, session)) is { Asked: true }, "a second question in the same reply");
        var banner = new Composer(f);
        Check(banner.Observe(Chat(voice, session)) is { Asked: false }, "a button that is always there");
        Check(banner.Observe(Chat(stopNow, session)) is { Asked: false }, "and stays there during a reply");
        var aside = new Composer(f);
        aside.Observe(Chat(voice));
        Check(aside.Observe(Chat(stopNow, B("Continue the plan", 10, 300, 346, 332))) is { Asked: false }, "a new title in the side list");
        Check(aside.Observe(Chat(stopNow, B("Allow", 600, 100, 680, 132))) is { Asked: false }, "far above the message box");
        Check(aside.Observe(Chat(stopNow, B("Allow", 600, 700, 680, 732, false))) is { Asked: false }, "a disabled button asks nothing");
        Check(aside.Observe(Chat(stopNow, B("Retry", 700, 840, 760, 872))) is { Asked: false }, "another button is no answer");
        var late2 = new Composer(f);
        Check(late2.Observe(Chat(stopNow, session)) is { Asked: true }, "the helper starts while the question is open");

        // The same signals drive the two existing state machines.
        Evidence Claude(Signals s, bool turn, params string[] buttons)
        {
            var e = new Evidence(rules, rules.Apps[0], false);
            foreach (var b in buttons) e.Include(true, b);
            e.Behavior(s, turn);
            return e;
        }
        var run = new Signals(true, false, true, false, "Behavior slot");
        var idleNow = new Signals(true, true, false, false, "Behavior composer");
        var ask = new Signals(true, false, true, true, "Behavior stop");
        Check(Claude(run, false).State == "running" && Claude(run, false).Controls == "Behavior slot", "evidence running");
        Check(Claude(idleNow, false).State == "ready", "evidence ready");
        Check(Claude(new(true, true, false, true, null), false).State == "ready", "answers without a reply under way");
        Check(Claude(new(true, true, false, true, null), true).State == "approval", "answers during a reply");
        Check(Claude(ask, false).State == "approval", "answers beside a stop button");
        var alone = new Signals(true, true, false, false, "Behavior composer", true);
        Check(Claude(alone, true).State == "approval" && Claude(alone, true).Controls == "Behavior composer | Behavior answer", "one answer during a reply");
        Check(Claude(alone, false).State == "ready", "one answer without a reply under way");
        Check(Claude(new(true, false, true, false, "Behavior stop", true), false).State == "approval", "one answer beside a stop button");
        Check(Claude(alone, true, "Allow for this session", "Send message").State == "approval", "one known name alone");
        Check(Claude(idleNow, false, "Stop response").State == "running", "a known name wins");
        Check(Claude(run, false, "Stop response").Controls == "Button Stop response id=-", "no second note for a known name");
        var reply = new ClaudeReply();
        Check(reply.Update(Claude(idleNow, false), 0) == "ready" && !reply.Active, "reply idle");
        Check(reply.Update(Claude(run, false), 400) == "running" && reply.Active, "reply running");
        Check(reply.Update(Claude(ask, reply.Active), 800) == "approval", "reply asks");
        Check(reply.Update(Claude(run, reply.Active), 1200) == "running", "reply goes on");
        Check(reply.Update(Claude(default, reply.Active), 1600) == "settling", "one unreadable snapshot");
        Check(reply.Update(Claude(idleNow, reply.Active), 2000) == "settling", "reply settling");
        Check(reply.Update(Claude(idleNow, reply.Active), 4100) == "complete", "reply complete");
        // The stop button leaves when the question comes up: a question, not the end.
        var asking = new ClaudeReply();
        Check(asking.Update(Claude(run, false), 0) == "running", "question: running");
        Check(asking.Update(Claude(alone, asking.Active), 400) == "approval" && !asking.Active, "question: asked");
        Check(asking.Update(Claude(idleNow, asking.Active), 800) == "ready", "question: waiting, no end of reply");
        Check(asking.Update(Claude(idleNow, asking.Active), 9000) == "ready", "question: still no end of reply");
        Check(asking.Update(Claude(run, asking.Active), 9400) == "running" && asking.Active, "question: answered");

        var catalog = AgentCatalog.Current;
        foreach (var agent in catalog.Agents)
        {
            AgentEvidence Agent(Signals s, bool pending)
            {
                var e = new AgentEvidence(rules, agent);
                e.Behavior(s, pending);
                return e;
            }
            if (agent.Generic)
            {
                Check(!Agent(ask, true).Running && !Agent(ask, true).Approval && !Agent(idleNow, false).Ready, "unknown apps keep exact names");
                continue;
            }
            var turn = new AgentTurn();
            Check(turn.Update(Agent(idleNow, turn.Pending), 0, false) == "ready", agent.Id);
            Check(turn.Update(Agent(run, turn.Pending), 300, false) == "running", agent.Id);
            Check(turn.Update(Agent(ask, turn.Pending), 600, false) == "approval", agent.Id);
            Check(turn.Update(Agent(run, turn.Pending), 900, false) == "running", agent.Id);
            Check(turn.Update(Agent(idleNow, turn.Pending), 1200, false) == "settling", agent.Id);
            Check(turn.Update(Agent(idleNow, turn.Pending), 3300, false) == "complete", agent.Id);
            Check(turn.Update(Agent(new(true, true, false, true, null), turn.Pending), 5000, false) != "approval", "old answers on an idle screen");
            Check(Agent(run, false).Controls == "Behavior slot" && Agent(idleNow, false).Composer, agent.Id);
        }

        // A label file replaces names. It cannot reach anything else.
        static JsonElement Json(string text) => JsonDocument.Parse(text).RootElement;
        var renamed = rules.WithLabels(Json("""{"Stop":["Halt reply"],"Send":{"Claude":["Dispatch"]},"Families":{"Stop":["halt"]},"Processes":["evil"],"Apps":[{"Id":"Evil"}]}"""));
        Check(renamed.Stop.SequenceEqual(["Halt reply"]) && renamed.Apps[0].Send.SequenceEqual(["Dispatch"]), "names replaced");
        Check(renamed.Families.IsStop("Halt now") && !renamed.Families.IsStop("Stop") && renamed.Families.IsSend("Send"), "families replaced");
        Check(renamed.Apps.Select(a => a.Id).SequenceEqual(rules.Apps.Select(a => a.Id)) &&
            renamed.Apps.Zip(rules.Apps).All(p => p.First.Processes.SequenceEqual(p.Second.Processes) && p.First.Toasts.SequenceEqual(p.Second.Toasts)) &&
            renamed.Apps[1].Send.SequenceEqual(rules.Apps[1].Send) && renamed.Allow.SequenceEqual(rules.Allow), "nothing else changed");
        foreach (var bad in new[] { """{"Stop":"Stop"}""", """{"Stop":[]}""", """{"Stop":[1]}""", """{"Stop":["a\u0007b"]}""", """{"Send":{"Claude":[]}}""",
            """{"Families":{"Stop":["UPPER"]}}""", """{"Families":{"Allow":["a b c"]}}""", """{"Families":[]}""", """[]""",
            "{\"Stop\":[\"" + new string('x', 97) + "\"]}", "{\"Allow\":[" + string.Join(",", Enumerable.Repeat("\"x\"", 65)) + "]}" })
        {
            try { rules.WithLabels(Json(bad)); Check(false, "accepted " + bad); }
            catch (InvalidDataException) { Check(true, "rejected"); }
        }
        var agents = catalog.WithLabels(Json("""{"Stop":["Halt"],"Agents":{"VS Code":{"Stop":["Stop","Halt"]},"Not yet known":{"Stop":["x"]},"Other AI":{"Stop":["Stop"]}},"Browsers":{"evil":"Evil"}}"""));
        var vs = agents.Agents.Single(a => a.Id == "VS Code");
        var vsBefore = catalog.Agents.Single(a => a.Id == "VS Code");
        Check(vs.Stop.SequenceEqual(["Stop", "Halt"]) && vs.Send.SequenceEqual(vsBefore.Send) && vs.Processes.SequenceEqual(vsBefore.Processes), "agent names replaced");
        Check(agents.Stop.SequenceEqual(["Halt"]) && agents.Agents.Length == catalog.Agents.Length && agents.Other.Stop.Length == 0 &&
            agents.Browsers.Count == catalog.Browsers.Count && agents.Packages.Count == catalog.Packages.Count, "catalog otherwise unchanged");
        foreach (var bad in new[] { """{"Agents":{"VS Code":{"Stop":"x"}}}""", """{"Agents":{"VS Code":[]}}""", """{"Agents":[]}""", """{"Stop":[]}""",
            "{\"Agents\":{\"VS Code\":{\"Send\":[" + string.Join(",", Enumerable.Repeat("\"x\"", 49)) + "]}}}" })
        {
            try { catalog.WithLabels(Json(bad)); Check(false, "accepted " + bad); }
            catch (InvalidDataException) { Check(true, "rejected"); }
        }

        var sight = new Sight(600_000);
        int told = 0;
        for (long t = 0; t <= 900_000; t += 2000) if (sight.Observe(false, true, t)) { told++; Check(t is >= 600_000 and < 606_000, "after ten minutes in front"); }
        Check(told == 1, "said once");
        Check(!sight.Observe(true, true, 901_000), "recognised again");
        for (long t = 902_000; t <= 1_400_000; t += 2000) Check(!sight.Observe(false, true, t), "counts from zero");
        var away = new Sight(600_000);
        for (long t = 0; t <= 3_000_000; t += 2000) Check(!away.Observe(false, false, t), "a window behind others does not count");
        var sleepy = new Sight(600_000);
        for (long t = 0; t <= 36_000_000; t += 3_600_000) Check(!sleepy.Observe(false, true, t), "a sleeping computer does not count");

        Console.WriteLine($"{n} behavior and label checks passed");
    }
}
