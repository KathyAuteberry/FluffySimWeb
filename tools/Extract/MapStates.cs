using System.Buffers.Binary;
using System.Text;
using Lumina;
using Lumina.Data.Files;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// Which pieces of a shared group each map-effect state shows. A state is a bit, the group's settings
// name the timeline each bit plays ("circle_on1", "circle_off"), and that timeline's C104 entries show
// or hide the pieces. Against a retail capture of the Futures Rewritten arena 154 of
// 156 states agree; the capture showed one floor overlay of phases 2 and 3 that these files hide.
static class MapStates
{
    // Where the scene chunk's offsets count from.
    private const int Scene = 20;

    // What a timeline does to the pieces: shows or hides them, or starts a timeline of a nested group.
    private sealed record Timeline(int Id, Dictionary<uint, bool> Shows, Dictionary<uint, int> Starts);
    private static readonly Timeline Still = new(0, [], []);

    public static SortedDictionary<string, uint[]> Of(GameData game, string sgb)
    {
        var states = new SortedDictionary<string, uint[]>(StringComparer.Ordinal);
        if (game.GetFile(sgb) is not { } file) return states;
        var timelines = Timelines(file.Data).ToDictionary(t => t.Id);
        var plays = file.Data.AsSpan(Scene + BinaryPrimitives.ReadInt32LittleEndian(file.Data.AsSpan(Scene + 20)) + 5, 16).ToArray();
        for (var bit = 0; bit < plays.Length; bit++)
        {
            if (!timelines.TryGetValue(plays[bit], out var timeline)) continue;
            var shown = new SortedSet<uint>();
            Collect(game, sgb, timeline, shown, 0, 0);
            states[(1u << bit).ToString()] = [.. shown];
        }
        return states;
    }

    // Numbers the pieces as Arena.Collect does: a byte of instance id for each level, outermost first.
    private static void Collect(GameData game, string path, Timeline playing, SortedSet<uint> shown, int depth, uint sub)
    {
        if (depth > 5 || game.GetFile<SgbFile>(path) is not { } sgb) return;
        foreach (var o in sgb.LayerGroups.SelectMany(g => g.Layers).SelectMany(l => l.InstanceObjects))
        {
            if (playing.Shows.TryGetValue(o.InstanceId, out var on) && !on) continue;
            var id = depth < 4 ? sub | (o.InstanceId & 0xFF) << (8 * (3 - depth)) : sub;
            if (o.Object is BGInstanceObject) shown.Add(id);
            else if (o.Object is SharedGroupInstanceObject child) Collect(game, child.AssetPath, Nested(game, child.AssetPath, playing.Starts.GetValueOrDefault(o.InstanceId)), shown, depth + 1, id);
        }
    }

    private static Timeline Nested(GameData game, string path, int id)
        => id != 0 && game.GetFile(path) is { } file ? Timelines(file.Data).Find(t => t.Id == id) ?? Still : Still;

    private static List<Timeline> Timelines(byte[] d)
    {
        int I(int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));
        var list = new List<Timeline>();
        var table = Scene + I(Scene + 16);
        for (int n = 0, at = table + I(table); n < I(table + 4); n++, at += 44)
        {
            var instances = new Dictionary<int, uint>();
            for (var k = 0; k < I(at + 12); k++) instances[I(at + I(at + 8) + k * 8)] = (uint)I(at + I(at + 8) + k * 8 + 4);
            list.Add(Read(I(at), d, at + I(at + 20), instances));
        }
        return list;
    }

    private static Timeline Read(int id, byte[] d, int start, Dictionary<int, uint> instances)
    {
        int I(int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));
        ushort H(int at) => BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(at));
        var timeline = new Timeline(id, [], []);
        if (Encoding.ASCII.GetString(d, start, 4) != "TMLB") return timeline;
        var items = new Dictionary<int, (string Kind, int At)>();
        for (int n = 0, at = start + 12; n < I(start + 8); n++, at += I(at + 4)) items[H(at + 8)] = (Encoding.ASCII.GetString(d, at, 4), at);
        IEnumerable<(string Kind, int At)> List(int item, int field) => Enumerable.Range(0, I(item + field + 4)).Select(k => items[H(item + 8 + I(item + field) + k * 2)]);
        foreach (var actor in items.Values.Where(i => i.Kind == "TMAC"))
            foreach (var entry in List(actor.At, 20).SelectMany(track => List(track.At, 12)).OrderBy(e => H(e.At + 10)))
            {
                if (!instances.TryGetValue(H(actor.At + 10), out var piece)) continue;
                if (entry.Kind == "C104") timeline.Shows[piece] = d[entry.At + 20] != 0;
                else if (entry.Kind == "C082") timeline.Starts[piece] = d[entry.At + 20];
            }
        return timeline;
    }
}
