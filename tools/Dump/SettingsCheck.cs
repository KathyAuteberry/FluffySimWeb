using AnoMech.Core.Game;
using AnoMech.Core.Game.Party;
using AnoMech.Scenarios;
using FluffySim.Web.Host;

namespace FluffySim.Dump;

//   dump --settings [--filter text] [--list]
//
// Opens every native scenario's settings as the page does, alone and as a host: sets every control to each of its values, resets,
// and writes what was changed out and in again. Says what FluffySim's own reset button leaves changed. --list prints the forms.
public static class SettingsCheck
{
    private static int bad, longest;

    public static int Run(Game game, string? filter, bool list)
    {
        SettingsJson.ChooseSeat(PartyRole.MeleeDpsA);
        int scenarios = 0, controls = 0, changes = 0;
        foreach (var scenario in game.Catalog.Scenarios.Where(s => s.Phase.Zone.IsFluffySimNative))
        {
            var id = scenario.FullName();
            if (filter is not null && !id.Contains(filter, StringComparison.OrdinalIgnoreCase)) continue;
            scenarios++;
            foreach (var hosting in new[] { false, true })
            {
                PerRole.ForceSeats = hosting;
                var name = hosting ? id + " (host)" : id;
                try
                {
                    var settings = new ScenarioSettings(scenario);
                    settings.Draw();
                    if (list && !hosting) Print(name, settings);
                    var rows = settings.Fight.Concat(hosting ? settings.PerPlayer : []).SelectMany(r => r.Items).Where(c => c.HasValue).ToList();
                    controls += rows.Count;
                    var before = SettingsJson.Write(settings);
                    foreach (var c in rows)
                    {
                        if (c.Value < 0 && c.Kind == "choice") Fail(name, $"{c.Key} has no value");
                        foreach (var value in Values(c))
                        {
                            settings.Draw();
                            var now = Find(settings, c.Key);
                            if (now is null || now.Written == value || now.Disabled) continue;
                            if (now.Kind == "choice" && now.Choices.First(x => x.Key == value).Disabled) continue;
                            if (!settings.Change(c.Key, value)) { Fail(name, $"{c.Key} refuses {value}"); continue; }
                            changes++;
                            // FluffySim takes a custom mask for all counterclockwise until one bit of it is set.
                            if (value == "custom-mask") continue;
                            if (Find(settings, c.Key)?.Written != value) Fail(name, $"{c.Key} set to {value} says {Find(settings, c.Key)?.Written}");
                            if (c.Key.StartsWith(ScenarioSettings.Players)) continue;
                            var set = settings.Changed;
                            if (!hosting) Own(name, scenario, settings, set);
                            settings.Apply(new Dictionary<string, string>());
                            if (settings.Changed.Count > 0) Fail(name, $"after {c.Key}={value} a reset leaves {Text(settings.Changed)}");
                            var ignored = settings.Apply(set);
                            if (ignored.Count > 0 || Text(settings.Changed) != Text(set)) Fail(name, $"{Text(set)} came back as {Text(settings.Changed)}, ignored {string.Join(",", ignored)}");
                        }
                        // The next control is tried with this one at its last value too.
                    }
                    var last = settings.Changed;
                    if (!hosting && Reset(scenario, settings) is { Count: > 0 } left) Console.WriteLine($"note {name}: its own reset leaves {Text(left)}");
                    if (!hosting && last.Count > 0)
                    {
                        settings.Apply(new Dictionary<string, string>());
                        settings.Apply(last);
                        if (Text(settings.Changed) != Text(last)) Fail(name, $"all together: {Text(last)} came back as {Text(settings.Changed)}");
                    }
                    if (id.EndsWith("Ultimate Relativity"))
                    {
                        Dictionary<string, string> mask = new() { ["hourglass-spins"] = "custom-mask", ["clockwise-mask-0-255"] = "77" };
                        if (settings.Apply(mask).Count > 0 || Text(settings.Changed) != Text(mask)) Fail(name, $"a custom mask came back as {Text(settings.Changed)}");
                    }
                    if (settings.Apply(new Dictionary<string, string> { ["no-such-setting"] = "x" }) is not ["no-such-setting"]) Fail(name, "an unknown name passed");
                    foreach (var row in settings.PerPlayer.SelectMany(r => r.Items).Where(c => c.Kind == "button").Select(c => c.Key).ToList()) settings.Change(row, "");
                    settings.Draw();
                    if (SettingsJson.Write(settings) is var after && !hosting && after != before) Fail(name, $"not the same after a reset:\n{before}\n{after}");
                }
                catch (Exception e) { Fail(name, e.ToString()); }
            }
            PerRole.ForceSeats = false;
        }
        Console.WriteLine($"{scenarios} scenarios, {controls} controls, {changes} changes, the plugin's settings at most {longest} letters, {bad} failures");
        return bad == 0 && scenarios > 0 ? 0 : 1;
    }

    // The same settings through the address the plugin's button opens, on a page that had others before.
    private static void Own(string name, IScenario scenario, ScenarioSettings settings, IReadOnlyDictionary<string, string> set)
    {
        var word = ScenarioSettingsLink.Write(scenario);
        if (word is null) { if (set.Count > 0) Fail(name, $"the plugin's address says nothing of {Text(set)}"); return; }
        longest = Math.Max(longest, word.Length);
        settings.Apply(new Dictionary<string, string>());
        var ignored = settings.ApplyOwn(word);
        if (ignored.Count > 0 || Text(settings.Changed) != Text(set) || ScenarioSettingsLink.Write(scenario) != word)
            Fail(name, $"the plugin's {Text(set)} came as {Text(settings.Changed)}, ignored {string.Join(",", ignored)}");
    }

    // What FluffySim's own button would leave, read without disturbing the form.
    private static IReadOnlyDictionary<string, string>? Reset(IScenario scenario, ScenarioSettings settings)
    {
        var recording = new SettingsRecording("reset-to-defaults");
        recording.Take(scenario.DrawSettings);
        if (!recording.Rows.SelectMany(r => r.Items).Any(c => c.Kind == "button")) return null;
        settings.Draw();
        return settings.Changed;
    }

    private static IEnumerable<string> Values(SettingsControl c) => c.Kind switch
    {
        "choice" => c.Choices.Select(x => x.Key),
        "check" => ["on", "off", "on"],
        _ => new[] { c.Min ?? 0, c.Max ?? 5, c.Min is { } min && c.Max is { } max ? c.Step < 1 ? (min + max) / 2 : Math.Floor((min + max) / 2) : 3 }.Select(v => c.Write(v)),
    };

    private static SettingsControl? Find(ScenarioSettings s, string key) => s.Fight.Concat(s.PerPlayer).SelectMany(r => r.Items).FirstOrDefault(c => c.Key == key);
    private static string Text(IReadOnlyDictionary<string, string> values) => string.Join("~", values.Select(v => $"{v.Key}.{v.Value}"));
    private static void Fail(string name, string what) { bad++; Console.WriteLine($"FAIL {name}: {what}"); }

    private static void Print(string name, ScenarioSettings settings)
    {
        Console.WriteLine($"\n== {name}");
        foreach (var row in settings.Fight)
            Console.WriteLine($"  {(row.Label ?? "-") + (row.Tip is null ? "" : " (?)")}: {string.Join(" | ", row.Items.Select(c => c.Kind switch
            {
                "choice" => $"{c.Text}[{c.Key}] {string.Join(" / ", c.Choices.Select((x, i) => (i == (int)c.Value ? "*" : "") + x.Name + "=" + x.Key))}",
                "check" => $"{c.Text}[{c.Key}] {c.Written}",
                "number" => $"{c.Text}[{c.Key}] {c.Written} ({c.Min}..{c.Max})",
                _ => $"<{c.Kind}> {c.Text}",
            } + (c.Tip is null ? "" : " (?)") + (c.Disabled ? " (off)" : "")))}");
    }
}
