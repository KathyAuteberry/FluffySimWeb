using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using AnoMech.Core.Game.Party;
using AnoMech.Multiplayer;

namespace FluffySim.Web.Host;

// FluffySim's own multiplayer, driven from the page: a session through a relay, shared with the
// plugin, where the host runs the sim and every peer shows the host's packets.
public static partial class SimHost
{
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
    public static void MpClaim(int role)
    {
        if (multiplayer is not { InSession: true }) return;
        fake!.BattleCharas.Player.ClassJob = PartyPresets.Standard[role].ClassJob;
        multiplayer.ClaimRole((PartyRole)role);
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
            w.WriteBoolean("waitingForHost", !mp.IsHost && mp.InSession && !mp.EverHeardFromHost);
            if (mp.MyClaimedRole is { } mine) w.WriteString("myRole", mine.ToString());
            w.WriteStartArray("members");
            foreach (var (peer, name) in mp.Session.Names)
            {
                w.WriteStartObject();
                w.WriteString("name", name);
                w.WriteBoolean("host", peer == mp.Session.HostId);
                w.WriteBoolean("me", peer == mp.MyPeerId);
                if (mp.Session.RoleOf(peer) is { } role) w.WriteString("role", role.ToString());
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }
}
