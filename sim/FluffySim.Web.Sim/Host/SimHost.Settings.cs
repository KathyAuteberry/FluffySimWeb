using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using AnoMech;
using AnoMech.Core.Game;
using AnoMech.Core.Game.Ai;
using AnoMech.Core.Game.Party;
using AnoMech.Scenarios;

namespace FluffySim.Web.Host;

// What the plugin's window offers beside the scenario list: the scenario's own settings, and the choices all of them share.
public static partial class SimHost
{
    private static int waymarkChoice;
    private static bool withoutParty;

    // For the runs started from now on. God mode also for the one that runs, as in the plugin; never in a session.
    [JSExport]
    public static void SetOptions(bool hardBots, bool showParty, bool godMode, bool alone, int waymarks)
    {
        Plugin.Config.BotDifficulty = hardBots ? BotDifficulty.Hard : BotDifficulty.Easy;
        Plugin.Config.ShowSimulatedParty = showParty;
        Plugin.Config.PracticeGodMode = godMode;
        if (multiplayer is not { InSession: true }) game!.GodMode = godMode;
        withoutParty = alone;
        waymarkChoice = waymarks;
    }

    // Each of these answers with the form as it is afterwards.
    [JSExport]
    public static string Settings(string scenarioId, int role) => Form(scenarioId, role, _ => null);

    [JSExport]
    public static string SettingsChange(string scenarioId, int role, string key, string value)
        => Form(scenarioId, role, s => { s.Change(key, value); return null; });

    // `values` as the form's "changed" has them; everything they don't name goes back to FluffySim's own value.
    [JSExport]
    public static string SettingsApply(string scenarioId, int role, string values)
        => Form(scenarioId, role, s => s.Apply(JsonSerializer.Deserialize<Dictionary<string, string>>(values)!));

    // As the plugin's own button writes them into its address.
    [JSExport]
    public static string SettingsOwn(string scenarioId, int role, string word)
        => Form(scenarioId, role, s => s.ApplyOwn(word));

    private static string Form(string scenarioId, int role, Func<ScenarioSettings, IReadOnlyList<string>?> does)
    {
        var chosen = game!.Catalog.Scenarios.First(s => s.FullName() == scenarioId);
        var inSession = multiplayer!.InSession;
        if (inSession && !multiplayer.IsHost) return SettingsJson.Guest(multiplayer.Session.ScenarioSettings);
        SettingsJson.ChooseSeat(inSession ? multiplayer.MyClaimedRole ?? (PartyRole)role : (PartyRole)role);
        var settings = ScenarioSettings.Of(chosen);
        settings.Running = inSession && multiplayer.Session.Started;
        var ignored = does(settings);
        settings.Draw();
        if (inSession) multiplayer.PublishScenarioSettings(chosen);
        return SettingsJson.Write(settings, ignored);
    }
}
