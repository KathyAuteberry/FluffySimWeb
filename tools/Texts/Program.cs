using System.Reflection;
using System.Text.Json;
using AnoMech;
using AnoMech.Core.Game.Party;
using AnoMech.Scenarios;
using FluffySim.Web.Host;

namespace FluffySim.Texts;

// Plays the scenarios headless through the page's own entry points (SimHost) and writes down every text that would
// reach the page, by where it stands: what web/japanese.test.mjs holds the translation against.
//
//   texts --out file [--duty name,name] [--seeds how many] [--from first seed] [--part n/of]
//
// Every strat is played from every seat: Learn Mode with a bot in the seat, which hears all orders, and once with
// a player who strays about, for what only a mistake says.
public static class Program
{
    private const double Step = 0.1;
    private static readonly SortedDictionary<string, SortedDictionary<string, string>> texts = [];
    private static string where = "";

    public static int Main(string[] args)
    {
        string? Arg(string name) => Array.IndexOf(args, name) is >= 0 and var i && i + 1 < args.Length ? args[i + 1] : null;
        var output = Arg("--out") ?? throw new ArgumentException("--out <file>");
        var duties = (Arg("--duty") ?? "Futures Rewritten,Dancing Mad,Dragonsong's Reprise,The Omega Protocol").Split(',');
        var seeds = int.Parse(Arg("--seeds") ?? "1");
        var from = int.Parse(Arg("--from") ?? "1");
        var part = (Arg("--part") ?? "0/1").Split('/').Select(int.Parse).ToArray();

        SimHost.Boot();
        SimHost.SetVerbose(false);
        using var catalog = JsonDocument.Parse(SimHost.Catalog());
        var fights = catalog.RootElement.EnumerateArray().Where(f => f.GetProperty("native").GetBoolean() && duties.Contains(f.GetProperty("duty").GetString())).ToList();
        var runs = 0;
        foreach (var fight in fights)
        {
            var id = where = fight.GetProperty("id").GetString()!;
            foreach (var field in (string[])["name", "duty", "phase", "zone"]) Add(field, fight.GetProperty(field).GetString());
            var strats = fight.GetProperty("strats").EnumerateArray().Select(s => s.GetString()!).ToList();
            foreach (var strat in strats) Add("strat", strat);
            if (part[0] == 0)
                foreach (var job in HotbarActions.JobsOfSeat.SelectMany(j => j).Distinct())
                {
                    using var bar = JsonDocument.Parse(SimHost.Hotbar(id, job));
                    foreach (var button in bar.RootElement.EnumerateArray()) Add("button", button.GetProperty("name").GetString());
                }
            for (var strat = 0; strat < Math.Max(1, strats.Count); strat++)
            for (var role = 0; role < 8; role++)
            {
                if (runs++ % part[1] != part[0]) continue;
                where = $"{id} [{(strat < strats.Count ? strats[strat] : "")}] seat {role}";
                for (var seed = from; seed < from + seeds; seed++)
                {
                    Play(id, strat, seed, role, stray: false);
                    Play(id, strat, seed, role, stray: true);
                }
            }
        }
        if (part[0] == 0) { Templates(duties); Settings(fights.Select(f => f.GetProperty("id").GetString()!).ToList()); }
        File.WriteAllText(output, JsonSerializer.Serialize(texts));
        Console.WriteLine($"{fights.Count} fights, {texts.Sum(t => t.Value.Count)} texts");
        return 0;
    }

    private static void Play(string id, int strat, int seed, int role, bool stray)
    {
        SimHost.SetLearn(true, true, false);
        Add("error", SimHost.Start(id, strat, seed, role, 0, !stray));
        var random = new Random(seed * 8 + role);
        double x = 0, z = 0;
        for (var n = 0; n < 9000; n++)
        {
            if (stray && n % 20 == 0) (x, z) = random.Next(3) == 0 ? (0, 0) : (random.NextDouble() * 2 - 1, random.NextDouble() * 2 - 1);
            using var shot = JsonDocument.Parse(SimHost.Frame(Step, x, z, double.NaN));
            var root = shot.RootElement;
            Hear(root);
            if (root.GetProperty("paused").GetBoolean()) SimHost.SetPaused(false);
            if (root.GetProperty("status").GetString() is not ("Running" or "RunningWithMistake" or "Failed") && n > 10) break;
        }
        SimHost.Stop();
        SimHost.Frame(0, 0, 0, double.NaN);
    }

    private static void Hear(JsonElement root)
    {
        Add("status", root, "status");
        foreach (var e in root.GetProperty("events").EnumerateArray()) Add("event", e.GetString());
        if (root.TryGetProperty("actors", out var actors))
            foreach (var a in actors.EnumerateArray())
            {
                if (a.TryGetProperty("hostile", out var hostile) && hostile.GetBoolean()) Add("enemy", a, "displayName");
                if (a.TryGetProperty("cast", out var cast)) Add("cast", cast, "name", cast.GetProperty("action").GetUInt32());
                foreach (var s in a.GetProperty("statuses").EnumerateArray()) Add("debuff", s, "name", s.GetProperty("id").GetUInt32());
            }
        if (root.TryGetProperty("casting", out var own)) Add("cast", own, "name");
        if (!root.TryGetProperty("learn", out var learn)) return;
        if (learn.TryGetProperty("timeline", out var timeline)) foreach (var m in timeline.EnumerateArray()) Add("timeline", m, "name");
        if (learn.TryGetProperty("sheet", out var sheet) && sheet.ValueKind == JsonValueKind.Object)
        {
            foreach (var c in sheet.GetProperty("columns").EnumerateArray()) Add("column", c.GetString());
            foreach (var r in sheet.GetProperty("rows").EnumerateArray()) foreach (var c in r.GetProperty("cells").EnumerateArray()) Add("cell", c.GetString());
        }
        if (learn.TryGetProperty("current", out var current)) Order(current);
        foreach (var list in (string[])["upcoming", "actions"]) foreach (var s in learn.GetProperty(list).EnumerateArray()) Order(s);
        foreach (var c in learn.GetProperty("cues").EnumerateArray()) Add("cue", c, "kind");
        foreach (var n in learn.GetProperty("notes").EnumerateArray()) Note(n);
        if (learn.TryGetProperty("graded", out var graded)) { Add("title", graded, "title"); Add("grade", graded, "grade"); }
        if (learn.TryGetProperty("paused", out var paused)) foreach (var n in paused.GetProperty("notes").EnumerateArray()) Note(n);
        if (learn.TryGetProperty("report", out var report)) foreach (var s in report.GetProperty("steps").EnumerateArray()) { Add("order", s, "text"); Add("grade", s, "grade"); }
    }

    // What Learn Mode's orders are filled in from, also the ones no run played here gave.
    private static void Templates(string[] duties)
    {
        const BindingFlags All = BindingFlags.Static | BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        foreach (var type in typeof(AnoMech.Core.Game.Learn.ILearnTexts).Assembly.GetTypes().Where(t => t is { IsClass: true, ContainsGenericParameters: false }))
        {
            if (!duties.Any(d => type.Namespace?.Contains(d switch { "Futures Rewritten" => ".FruNative", "Dancing Mad" => ".DmuNative", "Dragonsong's Reprise" => ".DsrNative", "The Omega Protocol" => ".TopNative", _ => d }) == true)) continue;
            foreach (var field in type.GetFields(All).Where(f => typeof(IEnumerable<KeyValuePair<string, string>>).IsAssignableFrom(f.FieldType)))
            {
                object? owner = null;
                if (!field.IsStatic) { if (type.GetConstructor(All & ~BindingFlags.Static, []) is not { } make) continue; owner = make.Invoke([]); }
                where = type.Name;
                if (field.GetValue(owner) is IEnumerable<KeyValuePair<string, string>> all) foreach (var (label, text) in all) { Add("template", text); Add("label", label); }
            }
        }
    }

    // Every form with every control at each of its values, alone and as a host, what a host is warned of and what the
    // host's choices say to a guest.
    private static void Settings(List<string> ids)
    {
        SettingsJson.ChooseSeat(PartyRole.ShieldHealer);
        foreach (var scenario in Plugin.Game.Catalog.Scenarios.Where(s => ids.Contains(s.FullName())))
        foreach (var hosting in new[] { false, true })
        {
            where = scenario.FullName();
            PerRole.ForceSeats = hosting;
            var settings = new ScenarioSettings(scenario);
            Form(scenario, settings);
            var defaults = Controls(settings).ToDictionary(c => c.Key, c => c.Written);
            // Every seat with the same wish first: that is what contradicts itself. The first choice says whose the others are.
            if (settings.PerPlayer.SelectMany(r => r.Items).FirstOrDefault(c => c.Kind == "choice") is { } seats)
                for (var n = 0; n < 10; n++)
                    foreach (var seat in seats.Choices)
                    {
                        settings.Change(seats.Key, seat.Key);
                        foreach (var key in settings.PerPlayer.SelectMany(r => r.Items).Where(c => c.Kind == "choice" && c.Key != seats.Key).Select(c => c.Key).ToList())
                            if (Controls(settings).FirstOrDefault(c => c.Key == key) is { } c && n < c.Choices.Count) settings.Change(key, c.Choices[n].Key);
                        Form(scenario, settings);
                    }
            // A ticked box stays so for a round, as it may bring other controls or hide some.
            HashSet<string> tried = [];
            foreach (var _ in new[] { "ticked", "as it was" })
            {
                while (Controls(settings).FirstOrDefault(c => !tried.Contains(c.Key)) is { } control)
                {
                    tried.Add(control.Key);
                    foreach (var value in Values(control)) if (settings.Change(control.Key, value)) Form(scenario, settings);
                    if (control.Kind != "check" && defaults.TryGetValue(control.Key, out var before)) settings.Change(control.Key, before);
                }
                settings.Apply(new Dictionary<string, string>());
            }
        }
        PerRole.ForceSeats = false;
    }

    private static IEnumerable<SettingsControl> Controls(ScenarioSettings s) => s.Fight.Concat(s.PerPlayer).SelectMany(r => r.Items).Where(c => c.HasValue);

    private static IEnumerable<string> Values(SettingsControl c) => c.Kind switch
    {
        "choice" => c.Choices.Select(x => x.Key),
        "check" => ["off", "on"],
        _ => Enumerable.Range(0, 33).Select(n => (c.Min ?? 0) + Math.Floor(n * ((c.Max ?? 8) - (c.Min ?? 0)) / 32)).Distinct().Select(v => c.Write(v)),
    };

    private static void Form(IScenario scenario, ScenarioSettings settings)
    {
        settings.Draw();
        foreach (var row in settings.Fight.Concat(settings.PerPlayer))
        {
            Add("setting", row.Label?.TrimEnd(':'));
            Add("setting", row.Tip);
            foreach (var c in row.Items)
            {
                Add("setting", c.Text);
                Add("setting", c.Tip);
                foreach (var choice in c.Choices) { Add("setting", choice.Name); Add("setting", choice.Tip); }
            }
        }
        foreach (var problem in settings.Conflicts) Add("setting", problem);
        foreach (var line in ScenarioSettingsSummary.Describe(scenario.SettingsOverrides)) Add("host", line);
    }

    private static void Order(JsonElement step) { Add("order", step, "text"); Add("label", step, "label"); Add("press", step, "name"); }

    private static void Note(JsonElement note)
    {
        Add("note", note, "title");
        foreach (var line in note.GetProperty("lines").EnumerateArray()) Add("note", line.GetString());
    }

    private static void Add(string kind, JsonElement from, string field, uint id = 0) { if (from.TryGetProperty(field, out var v)) Add(kind, v.GetString(), id); }

    // With the first place each was heard, and the number of the game's own row where it is one's name.
    private static void Add(string kind, string? text, uint id = 0)
    {
        if (string.IsNullOrEmpty(text)) return;
        var all = texts.TryGetValue(kind, out var known) ? known : texts[kind] = new(StringComparer.Ordinal);
        all.TryAdd(id == 0 ? text : $"{id} {text}", where);
    }
}
