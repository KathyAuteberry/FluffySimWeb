using System.Reflection;
using AnoMech.Core.SimObjects;

namespace FluffySim.Web.Host;

// The persistent effects a character carries (head markers, looping status-like effects). The fake
// client keeps nothing of AttachVfx, so they are read off the sim character itself.
public static class AttachedVfx
{
    private static readonly FieldInfo Owned = typeof(SimCharacter).GetField("ownedVfx", BindingFlags.NonPublic | BindingFlags.Instance)
        ?? throw new MissingFieldException(nameof(SimCharacter), "ownedVfx");

    public static IEnumerable<string> Of(SimCharacter character)
        => ((List<SimVfx>)Owned.GetValue(character)!).Where(v => v.IsActive).Select(v => v.Path);

    public static IEnumerable<SimCharacter> Characters(SimWorld world)
        => world.Party.FilledSlots().Select(s => s.member).OfType<SimCharacter>().Concat(world.Children.OfType<SimEnemy>());
}
