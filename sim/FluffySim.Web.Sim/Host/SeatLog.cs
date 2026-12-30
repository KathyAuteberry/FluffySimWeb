using System.Collections;
using System.Reflection;
using AnoMech.Core.Game;
using AnoMech.Core.Game.Party;
using AnoMech.Core.Native.Interfaces;
using AnoMech.Core.SimObjects;
using AnoMech.Multiplayer;

namespace FluffySim.Web.Host;

// Tells the page's recorder who sits where. PacketRecorder.TagSeats takes the party's own proxies, but in a
// session those are the ones multiplayer wrapped around the recorder's, which it has never seen.
internal sealed class SeatLog(PacketRecorder recorder, IBattleCharas inner) : IBattleCharas
{
    private static readonly FieldInfo Seats = typeof(PacketRecorder).GetField("seats", BindingFlags.NonPublic | BindingFlags.Instance)
        ?? throw new MissingFieldException(nameof(PacketRecorder), "seats");
    private static readonly Type Seat = Seats.FieldType.GetGenericArguments()[1];
    private static readonly Type Kind = Seat.GetGenericArguments()[1];
    private static readonly object Bot = Enum.Parse(Kind, "Bot"), Remote = Enum.Parse(Kind, "Remote"), LocalSeat = Enum.Parse(Kind, "LocalPlayer");

    private readonly Dictionary<uint, IBattleCharaProxy> doppels = new();
    private readonly SimCharacter?[] tagged = new SimCharacter?[8];

    public IBattleCharaProxy LocalPlayer => inner.LocalPlayer;

    public IBattleCharaProxy? SpawnBattleNpcFromPacket(EnemySpawnConfig config, Placement placement, out uint entityId)
        => inner.SpawnBattleNpcFromPacket(config, placement, out entityId);

    public IBattleCharaProxy? SpawnDoppel(PartyMemberPreset preset, byte level, Placement placement, out uint entityId)
    {
        var proxy = inner.SpawnDoppel(preset, level, placement, out entityId);
        if (proxy is not null) doppels[entityId] = proxy;
        return proxy;
    }

    public bool IsInCharacterManager(uint entityId) => inner.IsInCharacterManager(entityId);

    public void ReleaseSlot(int slot) => inner.ReleaseSlot(slot);

    // As TagSeats, whenever the seats changed. A guest's recorder hears only what the host's packets play on
    // a seat, a bot's slide included, so to it all the others are bots.
    public void Tag(SimParty party, bool guest)
    {
        var changed = false;
        for (var i = 0; i < tagged.Length; i++)
        {
            var member = party.Get(i);
            changed |= !ReferenceEquals(tagged[i], member);
            tagged[i] = member;
        }
        if (!changed) return;
        var seats = (IDictionary)Seats.GetValue(recorder)!;
        seats.Clear();
        foreach (var role in Enum.GetValues<PartyRole>())
        {
            var member = party.Get(role);
            var proxy = member is SimPlayer ? inner.LocalPlayer : member is null ? null : doppels.GetValueOrDefault(member.EntityId);
            if (proxy is null) continue;
            var kind = member is SimPlayer ? LocalSeat : member is SimNetworkPuppet && !guest ? Remote : Bot;
            seats[proxy] = Activator.CreateInstance(Seat, role, kind);
        }
    }
}
