using System.Reflection;
using System.Runtime.CompilerServices;
using AnoMech.Core.SimObjects;
using AnoMech.Tests;

namespace FluffySim.Web.Host;

// For tools/Dump: the effects a character carries (head markers, looping status-like effects). Persistent ones are read off the
// sim character; of the rest it keeps nothing, and only the fake client's list of all attached paths names them.
public static class AttachedVfx
{
    // The Status sheet's ParamEffect of a status whose param names its looping effect.
    public const byte LoopByParam = 28;

    private static readonly FieldInfo Owned = typeof(SimCharacter).GetField("ownedVfx", BindingFlags.NonPublic | BindingFlags.Instance)
        ?? throw new MissingFieldException(nameof(SimCharacter), "ownedVfx");

    public static IEnumerable<string> Of(SimCharacter character)
        => ((List<SimVfx>)Owned.GetValue(character)!).Where(v => v.IsActive).Select(v => v.Path);

    private sealed class Heard { public int Count; public readonly HashSet<SimVfx> Kept = []; }
    private static readonly ConditionalWeakTable<FakeCharacter, Heard> heard = new();

    // What was attached to play out by itself since the last call.
    internal static List<string> Loose(SimCharacter character, FakeBattleCharas charas)
    {
        if (charas.Find(character.EntityId) is not { } actor) return [];
        var known = heard.GetOrCreateValue(actor);
        if (known.Count > actor.AttachedVfx.Count) known.Count = 0;
        var fresh = actor.AttachedVfx.Skip(known.Count).ToList();
        known.Count = actor.AttachedVfx.Count;
        foreach (var kept in (List<SimVfx>)Owned.GetValue(character)!)
            if (known.Kept.Add(kept)) fresh.Remove(kept.Path);
        return fresh;
    }

    public static IEnumerable<SimCharacter> Characters(SimWorld world)
        => world.Party.FilledSlots().Select(s => s.member).OfType<SimCharacter>().Concat(world.Children.OfType<SimEnemy>());
}
