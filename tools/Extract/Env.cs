using System.Buffers.Binary;
using Lumina;
using Lumina.Data.Files;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// What the weather decides in a territory: which layout objects show.
//
// An object set file (.obsb) is a list of weathers, each with tracks
// (a type, and values keyed by the time of day). A layer names the object sets its objects follow, and track 0x1d
// of a set says whether they show. For Futures Rewritten and Dancing Mad this gives, for every object and
// weather, what a retail capture recorded.
static class Env
{
    private const int First = 0x24, Shown = 0x1d;

    private sealed record Track(int Type, List<int> Keys);

    // Object id → the weathers that show it, for the objects some weather hides.
    public static void Follow(GameData game, Layer layer, SortedDictionary<uint, SortedSet<uint>> shown, SortedSet<uint> known)
    {
        foreach (var set in layer.OBSetReferencedList)
        {
            if (game.GetFile(set.OBSetAssetPath) is not { } file) continue;
            var on = shown.TryGetValue(set.InstanceId, out var before) ? before : shown[set.InstanceId] = [];
            foreach (var (weather, tracks) in Weathers(file.Data))
            {
                known.Add(weather);
                // UNVERIFIED: of several keys the last one counts.
                if (tracks.Find(t => t.Type == Shown) is { } track && file.Data[track.Keys[^1] + 6] != 0) on.Add(weather);
            }
        }
    }

    private static int I(byte[] d, int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));

    // Offsets count from the start of the list or entry that holds them.
    private static IEnumerable<(uint Weather, List<Track> Tracks)> Weathers(byte[] d)
    {
        for (int n = 0, at = First; n < I(d, 0x1c); n++, at += 16)
        {
            var tracks = new List<Track>();
            for (int k = 0, t = at + I(d, at); k < I(d, at + 4); k++, t += 12)
            {
                var keys = t + I(d, t);
                tracks.Add(new(I(d, t + 8), [.. Enumerable.Range(0, I(d, t + 4)).Select(i => keys + I(d, keys + 4 * i))]));
            }
            yield return ((uint)I(d, at + 8), tracks);
        }
    }
}
