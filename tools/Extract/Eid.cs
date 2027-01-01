using System.Numerics;
using System.Text;
using System.Text.Json;
using Lumina;

// A skeleton's bind points (.eid): where effects hold on to a figure. Layout as in VFXEditor.
// bindpoints.json: skeleton → point id → [bone, x, y, z], the offset in the bone's own space. The
// points' rotations are left out: the page turns effects with the actor.
static class Eid
{
    private const int NewVersion = 0x3132;

    public static void Add(GameData game, string skeleton)
    {
        var kind = skeleton[0] switch { 'm' => "monster", 'd' => "demihuman", _ => "human" };
        if (game.GetFile($"chara/{kind}/{skeleton}/skeleton/base/b0001/eid_{skeleton}b0001.eid") is not { } file) { Console.WriteLine($"  no bind points for {skeleton}"); return; }
        Items.Line("bindpoints.json", skeleton, Read(file.Data));
    }

    // Where a skeleton's bind points are in its rest pose.
    public static Dictionary<int, float[]>? Rest(GameData game, string skeleton, Skeleton? bones)
    {
        var kind = skeleton[0] == 'm' ? "monster" : "demihuman";
        if (bones is null || game.GetFile($"chara/{kind}/{skeleton}/skeleton/base/b0001/eid_{skeleton}b0001.eid") is not { } file) return null;
        var world = bones.WorldMatrices();
        var rest = new Dictionary<int, float[]>();
        foreach (var (id, p) in Read(file.Data))
        {
            if (Array.IndexOf(bones.Names, (string)p[0]) is not (>= 0 and var bone)) continue;
            var at = Vector3.Transform(new((float)p[1], (float)p[2], (float)p[3]), world[bone]);
            rest[id] = [at.X, at.Y, at.Z];
        }
        return rest;
    }

    private static SortedDictionary<int, object[]> Read(byte[] data)
    {
        using var r = new BinaryReader(new MemoryStream(data));
        r.ReadInt32();
        var named = r.ReadInt16() == NewVersion;
        r.ReadInt16();
        var count = r.ReadInt32();
        r.ReadInt32();
        var points = new SortedDictionary<int, object[]>();
        for (var i = 0; i < count; i++)
        {
            var bone = named ? Name(r, 32) : "";
            var id = r.ReadInt32();
            float x = r.ReadSingle(), y = r.ReadSingle(), z = r.ReadSingle();
            r.ReadBytes(12);
            if (!named) bone = Name(r, 12);
            r.ReadInt32();
            points[id] = [bone, x, y, z];
        }
        return points;
    }

    private static string Name(BinaryReader r, int length) => Encoding.ASCII.GetString(r.ReadBytes(length)).Split('\0')[0];
}
