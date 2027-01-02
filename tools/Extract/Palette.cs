using System.Numerics;
using Lumina;

// chara/xls/charamake/human.cmp: the character creator's colour palettes, 4 bytes (RGBA) a colour.
// Two shared blocks (shader parameters, then the creator's swatches) of eyes, highlights and
// features (256 each) and lips/face paint (128 each); then, 768 colours in, per clan and sex: skin (256),
// hair (256 pairs, the colour and its partner), and the creator's skin and hair swatches (256 each).
static class Palette
{
    private const int Block = 3 * 256 + 4 * 128;
    private const int Clan = 256 + 512 + 256 + 256;

    // UNVERIFIED: the swatch colours stand in for what the shaders compute from the parameters,
    // so tints are close, not exact.
    public static Func<Materials.Baked, Vector4?>? Tint(GameData game, Human.Look look)
    {
        var d = game.GetFile("chara/xls/charamake/human.cmp")?.Data;
        if (d is null) return null;
        Vector3 At(int index) => new Vector3(d[index * 4], d[index * 4 + 1], d[index * 4 + 2]) / 255f;
        var clan = (look.Tribe - 1) * 2 + look.Gender; // the male one first
        var clanBase = 2 * Block + clan * Clan;
        var skin = At(clanBase + 256 + 512 + look.SkinColor);
        var hair = At(clanBase + 256 + 512 + 256 + 2 * look.HairColor);
        var eyes = At(Block + look.EyeColor);
        return baked =>
        {
            Vector3? target = baked.Shader switch { "skin.shpk" => skin, "hair.shpk" => hair, "iris.shpk" => eyes, _ => null };
            if (target is not { } t) return null;
            // The colour multiplies the baked texture: skin, irises, and hair strand shading.
            return new Vector4(Linear(t), 1);
        };
    }

    private static Vector3 Linear(Vector3 c) => new(Linear(c.X), Linear(c.Y), Linear(c.Z));
    private static float Linear(float c) => c <= 0.04045f ? c / 12.92f : MathF.Pow((c + 0.055f) / 1.055f, 2.4f);
}
