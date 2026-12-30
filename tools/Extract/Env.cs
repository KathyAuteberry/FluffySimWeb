using System.Buffers.Binary;
using System.Text;
using Lumina;
using Lumina.Data.Files;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// What the weather decides in a territory: which layout objects show, and the light, fog and sky.
//
// An environment file (.envb) and an object set file (.obsb) share one form: a list of weathers, each with tracks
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
            foreach (var (weather, tracks, _) in Weathers(file.Data))
            {
                known.Add(weather);
                // UNVERIFIED: of several keys the last one counts, as for the light.
                if (tracks.Find(t => t.Type == Shown) is { } track && file.Data[track.Keys[^1] + 6] != 0) on.Add(weather);
            }
        }
    }

    // UNVERIFIED readings, by comparing the values with pictures of the game:
    // sun: colour and strength; ambient: three more lights, which the page takes for light from above, the side and below; fog: colour, how far away it begins, how much
    // of it there is at the last distance (above 1 it is full sooner), how much of it covers the sky, and how thick the
    // mist is that lies below a height; sky: the colours above and below, and the number of its picture.
    // The sky's two colours are also those of the fog planes, whose strengths are veil: the even part's and the clouds'.
    // around: the arena's own ambient light, linear, the same from every side.
    // filter: the colour filter's brightness, contrast, and the ends of its curve (0 and 1 leave colours alone).
    public sealed record Look(float[] Sun, float[][] Ambient, float[] Fog, float FogNear, float FogMost, float FogFar, float FogOnSky, float Mist, float[] SkyHigh, float[] SkyLow, uint Sky, float[] Veil, float[] Filter, float[]? Around);

    public static SortedDictionary<uint, Look> Looks(GameData game, string level, string? ambient)
    {
        var looks = new SortedDictionary<uint, Look>();
        if (game.GetFile(level) is not { } lvb) return looks;
        var path = Encoding.ASCII.GetString(lvb.Data).Split('\0').FirstOrDefault(s => s.EndsWith(".envb", StringComparison.Ordinal));
        if (path is null || game.GetFile(path) is not { } file) return looks;
        var d = file.Data;
        var around = ambient is null ? [] : Around(game.GetFile(ambient)?.Data ?? []);
        foreach (var (weather, tracks, pictures) in Weathers(d))
        {
            int Key(int type) => tracks.Find(t => t.Type == type)?.Keys[^1] ?? -1;
            float F(int at) => BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(at));
            // A colour stands apart, its place counted from the key: red, green, blue, 255 and a strength.
            float[] Colour(int key, int field) { var at = key + I(d, key + field); return [d[at], d[at + 1], d[at + 2], F(at + 4)]; }
            int sun = Key(0), glints = Key(1), fog = Key(13), sky = Key(7), filter = Key(10);
            if (sun < 0 || glints < 0 || fog < 0) continue;
            looks[weather] = new(Colour(sun, 4), [Colour(glints, 4), Colour(glints, 8), Colour(glints, 12)], Colour(fog, 4), F(fog + 8), F(fog + 12) * F(fog + 20), F(fog + 16), F(fog + 20) * F(fog + 24), F(fog + 36),
                sky < 0 ? [0, 0, 0, 0] : Colour(sky, 8), sky < 0 ? [0, 0, 0, 0] : Colour(sky, 12), (uint)I(d, pictures + 4),
                sky < 0 ? [0, 0] : [F(sky + 16), F(sky + 20)], filter < 0 ? [0, 0, 0, 1] : [F(filter + 12), F(filter + 16), F(filter + 40), F(filter + 44)], around.Count == 0 ? null : around[Math.Min(looks.Count, around.Count - 1)]);
        }
        return looks;
    }

    // One set of spherical harmonics for each weather: nine values each of red, green and blue. Only the first, the even
    // part, is read: the others stay under 2% of it in the arenas seen. 0.8862 is the game's own factor for it.
    // UNVERIFIED: that the sets are in the order of the weathers; within an arena they are nearly alike.
    private static List<float[]> Around(byte[] d)
    {
        const int Header = 172, Set = 112;
        var sets = new List<float[]>();
        for (var at = Header; at + Set <= d.Length; at += Set)
            sets.Add([.. Enumerable.Range(0, 3).Select(c => 0.8862f * Math.Max(0, BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(at + 36 * c))))]);
        return sets;
    }

    private static int I(byte[] d, int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));

    // Offsets count from the start of the list or entry that holds them.
    private static IEnumerable<(uint Weather, List<Track> Tracks, int Pictures)> Weathers(byte[] d)
    {
        for (int n = 0, at = First; n < I(d, 0x1c); n++, at += 16)
        {
            var tracks = new List<Track>();
            for (int k = 0, t = at + I(d, at); k < I(d, at + 4); k++, t += 12)
            {
                var keys = t + I(d, t);
                tracks.Add(new(I(d, t + 8), [.. Enumerable.Range(0, I(d, t + 4)).Select(i => keys + I(d, keys + 4 * i))]));
            }
            yield return ((uint)I(d, at + 8), tracks, at + I(d, at + 12));
        }
    }
}
