using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using AnoMech.Core.Game.Party;
using AnoMech.Multiplayer;
using AnoMech.Scenarios;

namespace FluffySim.Web.Host;

// FluffySim's own multiplayer, driven from the page: a session through a relay, shared with the
// plugin, where the host runs the sim and every peer shows the host's packets.
public static partial class SimHost
{
    // The fights this page offers, by FullName; null for all. Before hosting or joining.
    [JSExport]
    public static void MpPlayable(string[]? ids) => multiplayer!.PlayableScenarios = ids;

    [JSExport]
    public static string MpHost(string relayUrl, string name)
    {
        if (multiplayer!.InSession) return "Already in a session.";
        Stop();
        multiplayer.DisplayName = name;
        multiplayer.HostSession(relayUrl);
        return multiplayer.ConnectionError ?? "";
    }

    [JSExport]
    public static string MpJoin(string relayUrl, string code, string name)
    {
        if (multiplayer!.InSession) return "Already in a session.";
        Stop();
        multiplayer.DisplayName = name;
        multiplayer.JoinSession(relayUrl, code);
        return multiplayer.ConnectionError ?? "";
    }

    [JSExport]
    public static void MpLeave()
    {
        if (multiplayer is not { InSession: true }) return;
        multiplayer.LeaveSession();
        if (game!.Status >= AnoMech.Core.Game.SessionStatus.InZone) game.Leave();
    }

    // A real player's job always fits their seat, and the others read the job from their hello.
    [JSExport]
    public static void MpClaim(int role, int job)
    {
        if (multiplayer is not { InSession: true }) return;
        fake!.BattleCharas.Player.ClassJob = JobFor(role, job);
        multiplayer.ClaimRole((PartyRole)role);
    }

    // The fight picked in the host's menu, which the guests are told before it starts.
    [JSExport]
    public static void MpChoose(string scenarioId)
    {
        var chosen = game!.Catalog.Scenarios.FirstOrDefault(s => s.FullName() == scenarioId);
        multiplayer!.PublishSelectedScenario(chosen);
        multiplayer.PublishScenarioSettings(chosen);
    }

    [JSExport]
    public static void MpRelease() => multiplayer?.ReleaseRole();

    // Why the host can't start yet: MultiplayerManager only logs most of these, the plugin's window says them.
    private static string? StartRefusal(IScenario chosen)
    {
        var mp = multiplayer!;
        if (!mp.IsConnected) return "Not connected to the relay.";
        if (!chosen.SupportsMultiplayer) return "This mechanic can't be played together.";
        if (mp.MyClaimedRole is not { } mine) return "Take a seat first.";
        if (!chosen.Party.Has(mine)) return "Your seat isn't in this duty: take another one.";
        if (chosen.SettingsConflicts is { Count: > 0 } conflicts) return string.Join(" ", conflicts);
        if (mp.Session.Names.Keys.Select(mp.VersionProblem).FirstOrDefault(p => p is not null) is { } versionProblem) return versionProblem;
        if (mp.UnplayableReason(chosen) is { } unplayable) return unplayable;
        foreach (var peer in mp.Session.Names.Keys)
            if (!mp.Session.ClaimedBy.ContainsValue(peer)) return $"{mp.Session.NameOf(peer)} hasn't taken a seat yet.";
        return null;
    }

    // The sim's info-level log too (?verbose on the page).
    [JSExport]
    public static void SetVerbose(bool verbose) => ConsoleLog.Verbose = verbose;

    [JSExport]
    public static string MpState()
    {
        var mp = multiplayer!;
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream))
        {
            w.WriteStartObject();
            w.WriteBoolean("inSession", mp.InSession);
            w.WriteBoolean("isHost", mp.IsHost);
            w.WriteBoolean("connected", mp.IsConnected);
            w.WriteBoolean("reconnecting", mp.IsReconnecting);
            w.WriteString("code", mp.SessionCode);
            w.WriteString("error", mp.ConnectionError ?? mp.SessionEndReason ?? mp.StartCheckFailureReason ?? mp.RunEndReason);
            w.WriteString("waitingOn", mp.StartWaitingOn);
            w.WriteBoolean("checking", mp.IsStartCheckPending);
            w.WriteBoolean("started", mp.Session.Started);
            w.WriteString("scenario", mp.TryResolveScenario()?.FullName());
            w.WriteString("missing", mp.MissingScenario);
            if (mp is { InSession: true, IsHost: true })
            {
                w.WriteStartObject("unplayable");
                foreach (var fight in game!.Catalog.Scenarios)
                    if (mp.UnplayableReason(fight) is { } reason) w.WriteString(fight.FullName(), reason);
                w.WriteEndObject();
            }
            w.WriteBoolean("waitingForHost", !mp.IsHost && mp.InSession && !mp.EverHeardFromHost);
            if (mp.MyClaimedRole is { } mine) w.WriteString("myRole", mine.ToString());
            w.WriteStartArray("members");
            foreach (var (peer, name) in mp.Session.Names)
            {
                w.WriteStartObject();
                w.WriteString("name", name);
                w.WriteBoolean("host", peer == mp.Session.HostId);
                w.WriteBoolean("me", peer == mp.MyPeerId);
                w.WriteString("versionProblem", mp.VersionProblem(peer));
                if (mp.Session.Jobs.TryGetValue(peer, out var job)) w.WriteNumber("job", job);
                if (mp.Session.RoleOf(peer) is { } role) w.WriteString("role", role.ToString());
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }
}
