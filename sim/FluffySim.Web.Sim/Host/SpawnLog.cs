using AnoMech.Core.Game;
using AnoMech.Core.Game.Party;
using AnoMech.Core.Native.Interfaces;
using AnoMech.Core.SimObjects;

namespace FluffySim.Web.Host;

// What each packet-spawned NPC was spawned as. A peer has no SimEnemy for the host's NPCs, only the
// actors the host's packets built, and the page needs their model and name.
internal sealed class SpawnLog(IBattleCharas inner) : IBattleCharas
{
    public Dictionary<uint, EnemySpawnConfig> Configs { get; } = new();

    public IBattleCharaProxy LocalPlayer => inner.LocalPlayer;

    public IBattleCharaProxy? SpawnBattleNpcFromPacket(EnemySpawnConfig config, Placement placement, out uint entityId)
    {
        var proxy = inner.SpawnBattleNpcFromPacket(config, placement, out entityId);
        if (proxy is not null) Configs[entityId] = config;
        return proxy;
    }

    public IBattleCharaProxy? SpawnDoppel(PartyMemberPreset preset, byte level, Placement placement, out uint entityId)
        => inner.SpawnDoppel(preset, level, placement, out entityId);

    public bool IsInCharacterManager(uint entityId) => inner.IsInCharacterManager(entityId);

    public void ReleaseSlot(int slot) => inner.ReleaseSlot(slot);
}
