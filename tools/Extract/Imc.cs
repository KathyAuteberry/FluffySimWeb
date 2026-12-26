using System.Buffers.Binary;
using Lumina;

// A model's variants (.imc): which material folder a variant wears and which effect it carries. A
// variant on material 0 has no surface at all; its effect is all the game shows (an orb of light).
static class Imc
{
    public readonly record struct Variant(int Material, int Vfx);

    // The folder of one model: chara/monster/m0904/obj/body/b0001, chara/demihuman/d1049/obj/equipment/e0001.
    public static Variant? Read(GameData game, string folder, int variant, int part = 0)
    {
        if (game.GetFile($"{folder}/{folder[(folder.LastIndexOf('/') + 1)..]}.imc") is not { } file) return null;
        var d = file.Data;
        var count = BinaryPrimitives.ReadUInt16LittleEndian(d);
        var parts = Math.Max(1, System.Numerics.BitOperations.PopCount(BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(2))));
        // The first row is the default, for variants the file doesn't list.
        var at = 4 + 6 * ((variant <= count ? variant : 0) * parts + Math.Min(part, parts - 1));
        return at + 6 <= d.Length ? new(d[at], d[at + 4]) : null;
    }

    // Monsters' effects are vm0001, equipment's ve0001.
    public static string? Effect(GameData game, string folder, int vfx, char kind)
        => vfx > 0 && $"{folder}/vfx/eff/v{kind}{vfx:D4}.avfx" is var path && game.FileExists(path) ? path : null;
}
