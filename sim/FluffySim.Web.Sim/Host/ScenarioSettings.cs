using AnoMech.Scenarios;

namespace FluffySim.Web.Host;

// A scenario's settings as a form: what its own windows draw (sim/SettingsStandIn.cs), what of it was changed,
// and changing it by drawing again.
public sealed class ScenarioSettings(IScenario scenario)
{
    // Rows only a host sees: which mechanic each seat gets.
    public const string Players = "players/";
    private const string ResetLabel = "Reset to defaults";

    private static readonly Dictionary<IScenario, ScenarioSettings> all = [];
    public static ScenarioSettings Of(IScenario scenario)
        => all.TryGetValue(scenario, out var known) ? known : all[scenario] = new(scenario);

    // What each control said when it was first drawn, before anybody could change it.
    private readonly Dictionary<string, double> defaults = [];

    // Set while the host's fight runs: only what stays editable then can be changed.
    public bool Running;

    public List<SettingsRow> Fight { get; private set; } = [];
    public List<SettingsRow> PerPlayer { get; private set; } = [];

    private IEnumerable<SettingsControl> FightControls => Fight.SelectMany(r => r.Items).Where(c => c.HasValue);
    public IReadOnlyDictionary<string, string> Changed => FightControls.Where(c => !IsDefault(c)).ToDictionary(c => c.Key, c => c.Written);
    public IEnumerable<string> Shown => FightControls.Select(c => c.Key);
    public IReadOnlyList<string> Conflicts => scenario.SettingsConflicts;

    private bool IsDefault(SettingsControl control) => control.Is(defaults[control.Key]);

    public void Draw() => Draw(null, 0);

    private void Draw(string? change, double to)
    {
        var fight = new SettingsRecording(change, to);
        var players = new SettingsRecording(change, to) { Prefix = Players };
        fight.Take(scenario.DrawSettings, Running);
        if (PerRole.SeatsActive && scenario.HasPerPlayerSettings) players.Take(scenario.DrawPerPlayerSettings, Running);
        // As in the plugin, open to a host while the fight runs.
        fight.Take(scenario.DrawMultiplayerSettings);
        if (change is not null) return;
        // The page's own button resets everything; for the seats FluffySim's is the one that does.
        Fight = [.. fight.Rows.Where(r => r.Items is not [{ Kind: "button", Text: ResetLabel }])];
        PerPlayer = players.Rows;
        foreach (var control in FightControls) defaults.TryAdd(control.Key, control.Value);
    }

    // False when there is no such control now, or it takes no such value.
    public bool Change(string key, string value)
    {
        Draw();
        var control = Fight.Concat(PerPlayer).SelectMany(r => r.Items).FirstOrDefault(c => c.Key == key && c.Kind != "" && key != "");
        if (control is null || control.Disabled) return false;
        var to = control.Kind == "button" ? 0 : control.Read(value);
        if (to is not { } wanted || control.Kind == "choice" && control.Choices[(int)wanted].Disabled) return false;
        Draw(key, wanted);
        Draw();
        return true;
    }

    // The settings of a plugin elsewhere, whether a control here shows them or not. Returns the names that meant nothing.
    public IReadOnlyList<string> ApplyOwn(string word)
    {
        Draw();
        var ignored = ScenarioSettingsLink.Read(scenario, word);
        Draw();
        return ignored;
    }

    // Everything as `values` has it, and what it doesn't name as FluffySim has it. One control may show, hide or move
    // others, so each step looks at the form afresh. Returns the names that meant nothing.
    public IReadOnlyList<string> Apply(IReadOnlyDictionary<string, string> values)
    {
        HashSet<string> refused = [], met = [];
        Draw();
        for (var steps = 4 * (values.Count + Shown.Count()) + 20; steps > 0; steps--)
        {
            foreach (var c in FightControls) met.Add(c.Key);
            foreach (var c in FightControls)
                if (values.TryGetValue(c.Key, out var v) && c.Read(v) is null) refused.Add(c.Key);
            var off = FightControls.Where(c => !c.Disabled && !refused.Contains(c.Key) && !c.Is(Wanted(c))).ToList();
            if (off.Count == 0) break;
            // Back to FluffySim's own first, the last one first: what shows a control comes before it. And what another
            // choice still blocks comes after what unblocks it.
            var order = off.Where(c => !values.ContainsKey(c.Key)).Reverse().Concat(off.Where(c => values.ContainsKey(c.Key))).ToList();
            var next = order.FirstOrDefault(c => !Blocked(c)) ?? order[0];
            var to = Wanted(next);
            Draw(next.Key, to);
            Draw();
            if (FightControls.FirstOrDefault(c => c.Key == next.Key) is { } now && !now.Is(to)) refused.Add(next.Key);
        }
        // Two that exclude each other: FluffySim's own values for both.
        foreach (var c in FightControls.Where(c => c is { Kind: "choice", Value: >= 0 } && c.Choices[(int)c.Value].Disabled && !c.Disabled && !IsDefault(c)).ToList())
        {
            refused.Add(c.Key);
            Draw(c.Key, defaults[c.Key]);
            Draw();
        }
        return [.. values.Where(v => !met.Contains(v.Key) || FightControls.FirstOrDefault(c => c.Key == v.Key) is { } c && c.Written != v.Value).Select(v => v.Key)];

        double Wanted(SettingsControl c) => values.TryGetValue(c.Key, out var v) && c.Read(v) is { } read ? read : defaults[c.Key];
        bool Blocked(SettingsControl c) => c.Kind == "choice" && Wanted(c) is >= 0 and var n && c.Choices[(int)n].Disabled;
    }
}
