using System.Text;
using System.Text.Json;
using Lumina;

// A skeleton's bind points (.eid): where effects hold on to a figure. Layout as in VFXEditor.
// bindpoints.json: skeleton → point id → [bone, x, y, z], the offset in the bone's own space. The
// points' rotations are left out: the page turns effects with the actor.
static class Eid
{
    private const int NewVersion = 0x3132;

    public static void Add(GameData game, string output, string skeleton)
    {
        var kind = skeleton[0] switch { 'm' => "monster", 'd' => "demihuman", _ => "human" };
        if (game.GetFile($"chara/{kind}/{skeleton}/skeleton/base/b0001/eid_{skeleton}b0001.eid") is not { } file) { Console.WriteLine($"  no bind points for {skeleton}"); return; }
        var path = Path.Combine(output, "bindpoints.json");
        var all = File.Exists(path) ? JsonSerializer.Deserialize<SortedDictionary<string, SortedDictionary<int, object[]>>>(File.ReadAllText(path)) ?? [] : [];
        all[skeleton] = Read(file.Data);
        File.WriteAllText(path, JsonSerializer.Serialize(all));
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
