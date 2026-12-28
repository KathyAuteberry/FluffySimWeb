using System.Buffers.Binary;
using System.Text;
using Lumina;
using Lumina.Data.Files;
using static Lumina.Data.Parsing.Layer.LayerCommon;
using static Lumina.Data.Parsing.Common;

// Which pieces of a shared group each map-effect state shows. A state is a bit, the group's settings
// name the timeline each bit plays ("circle_on1", "circle_off"), and that timeline's C104 (fading) and
// C019 (at once) entries show or hide the pieces. Against a retail capture of the Futures Rewritten arena 154 of
// 156 states agree; the capture showed one floor overlay of phases 2 and 3 that these files hide.
static class MapStates
{
    // Where the scene chunk's offsets count from.
    private const int Scene = 20;

    // What a timeline does to the pieces: shows or hides them, starts a timeline of a nested
    // group, moves them, or tells an effect to start (C058), stop (C019 again) or fire one of its triggers (C059,
    // counted from 1). Times are frames at 30 a second.
    private sealed record Timeline(int Id, Dictionary<uint, bool> Shows, Dictionary<uint, (int Id, int Time)> Starts, Dictionary<uint, int> Moves, List<(uint Piece, int Time, int Kind, int Trigger)> Effects)
    {
        // The frame its last fade ends. A C104 entry holds its fade's length, 1 for none.
        public int Faded { get; set; }
        public bool Automatic { get; set; }
        public List<float[]> Fades { get; } = [];
        public List<Move> Paths { get; } = [];
    }

    // From frame At a piece follows curves for Frames: axes 0 to 2 its position, 3 to 5 its rotation in radians, 6 to 8
    // its scale, each a list of [frame, value, slope in, slope out], slopes a frame.
    public sealed record Move(uint Piece, int At, int Frames, SortedDictionary<int, List<float[]>> Axes);

    // What a state's timeline does to the pieces at the top of a group: Shows as [piece, frame, frames it fades, 1 shown
    // or 0 hidden]. The state bits are those of Plays.
    public sealed record Pieces(List<float[]> Shows, List<Move> Moves);

    public static SortedDictionary<string, Pieces> PiecesOf(GameData game, string sgb)
    {
        var all = new SortedDictionary<string, Pieces>(StringComparer.Ordinal);
        if (game.GetFile(sgb) is not { } file) return all;
        var timelines = Timelines(file.Data).ToDictionary(t => t.Id);
        var bits = file.Data.AsSpan(Scene + BinaryPrimitives.ReadInt32LittleEndian(file.Data.AsSpan(Scene + 20)) + 5, 16).ToArray();
        for (var bit = 0; bit < bits.Length; bit++)
            if (timelines.TryGetValue(bits[bit], out var timeline)) all[(1u << bit).ToString()] = new(timeline.Fades, timeline.Paths);
        if (timelines.Values.FirstOrDefault(t => t.Automatic) is { } first) all["0"] = new(first.Fades, first.Paths);
        return all;
    }
    private static readonly Timeline Still = new(0, [], [], [], []);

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

    public sealed record Play(int Faded, List<long[]> Do);

    private const int Begin = 0, End = 1, Fire = 2;

    // What each state bit's timeline does over time: the frame its fades between pieces end, and what it tells its
    // effects, each as [place in the group (numbered as Collect does), frame, begin/end/fire, trigger from 0].
    // An effect runs until it is told to end, whatever plays in between: Forsaken's tower gets its ring in one
    // state and keeps the pillar of the last. A map effect names two bits: the timeline to play, and the state a
    // latecomer sees. Bit 0 is the timeline marked to play without being told.
    public static SortedDictionary<string, Play> Plays(GameData game, string sgb)
    {
        var plays = new SortedDictionary<string, Play>(StringComparer.Ordinal);
        if (game.GetFile(sgb) is not { } file) return plays;
        var timelines = Timelines(file.Data).ToDictionary(t => t.Id);
        var bits = file.Data.AsSpan(Scene + BinaryPrimitives.ReadInt32LittleEndian(file.Data.AsSpan(Scene + 20)) + 5, 16).ToArray();
        for (var bit = 0; bit < bits.Length; bit++)
        {
            if (!timelines.TryGetValue(bits[bit], out var timeline)) continue;
            plays[(1u << bit).ToString()] = Told(timeline);
        }
        if (timelines.Values.FirstOrDefault(t => t.Automatic) is { } first) plays["0"] = Told(first);
        return plays;

        Play Told(Timeline timeline)
        {
            var steps = new List<long[]>();
            Tell(game, sgb, timeline, steps, 0, 0, 0);
            return new(timeline.Faded, [.. steps.OrderBy(s => s[1])]);
        }
    }

    private static void Tell(GameData game, string path, Timeline playing, List<long[]> steps, int depth, uint sub, int time)
    {
        if (depth > 3 || game.GetFile<SgbFile>(path) is not { } sgb) return;
        foreach (var o in sgb.LayerGroups.SelectMany(g => g.Layers).SelectMany(l => l.InstanceObjects))
        {
            var id = sub | (o.InstanceId & 0xFF) << (8 * (3 - depth));
            if (o.Object is VFXInstanceObject)
                steps.AddRange(playing.Effects.Where(e => e.Piece == o.InstanceId).Select(e => new long[] { id, time + e.Time, e.Kind, e.Trigger }));
            else if (o.Object is SharedGroupInstanceObject child && playing.Starts.TryGetValue(o.InstanceId, out var start))
                Tell(game, child.AssetPath, Nested(game, child.AssetPath, start.Id), steps, depth + 1, id, time + start.Time);
        }
    }

    // Where a group's timelines put its pieces, for those they all put in one place: the glow under the
    // Futures Rewritten arena is stored 75 m too low and every state lifts it. A C013 entry names the
    // curves (TMFC): position (0x40 to 0x42), rotation in degrees (0x43 to 0x45) and scale (0x47 to 0x49),
    // each with the offset and the count of its keys. A piece that moves, or that some
    // state shows without placing it, keeps its stored place.
    public static Dictionary<uint, Transformation> Places(byte[] d)
    {
        int I(int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));
        var places = new Dictionary<uint, Transformation>();
        var moving = new HashSet<uint>();
        var timelines = Timelines(d);
        foreach (var (piece, curves) in timelines.SelectMany(t => t.Moves))
        {
            var v = new Dictionary<int, float>();
            for (int n = 0, track = curves + 8 + I(curves + 12) + 8; n < I(curves + 16); n++, track += 16)
                if (I(track + 8) == 1) v[d[track]] = BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(track + I(track + 4) + 8));
            Vector3? Of(int first) => v.TryGetValue(first, out var x) && v.TryGetValue(first + 1, out var y) && v.TryGetValue(first + 2, out var z) ? new Vector3 { X = x, Y = y, Z = z } : null;
            if (Of(0x40) is not { } at || Of(0x43) is not { } turn || Of(0x47) is not { } size) { moving.Add(piece); continue; }
            const float Degree = MathF.PI / 180;
            var place = new Transformation { Translation = at, Rotation = new Vector3 { X = turn.X * Degree, Y = turn.Y * Degree, Z = turn.Z * Degree }, Scale = size };
            if (places.TryGetValue(piece, out var other) && !(Same(other.Translation, place.Translation) && Same(other.Rotation, place.Rotation) && Same(other.Scale, place.Scale))) moving.Add(piece);
            places[piece] = place;
        }
        foreach (var piece in places.Keys.ToList())
        {
            var shown = timelines.Where(t => t.Shows.GetValueOrDefault(piece)).ToList();
            if (moving.Contains(piece) || shown.Count == 0 || !shown.All(t => t.Moves.ContainsKey(piece))) places.Remove(piece);
        }
        return places;
    }

    private static bool Same(Vector3 a, Vector3 b) => a.X == b.X && a.Y == b.Y && a.Z == b.Z;

    // Numbers the pieces as Arena.Collect does: a byte of instance id for each level, outermost first.
    private static void Collect(GameData game, string path, Timeline playing, SortedSet<uint> shown, int depth, uint sub)
    {
        if (depth > 5 || game.GetFile<SgbFile>(path) is not { } sgb) return;
        foreach (var o in sgb.LayerGroups.SelectMany(g => g.Layers).SelectMany(l => l.InstanceObjects))
        {
            if (playing.Shows.TryGetValue(o.InstanceId, out var on) && !on) continue;
            var id = depth < 4 ? sub | (o.InstanceId & 0xFF) << (8 * (3 - depth)) : sub;
            if (o.Object is BGInstanceObject) shown.Add(id);
            else if (o.Object is SharedGroupInstanceObject child) Collect(game, child.AssetPath, Nested(game, child.AssetPath, playing.Starts.GetValueOrDefault(o.InstanceId).Id), shown, depth + 1, id);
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
            var timeline = Read(I(at), d, at + I(at + 20), instances);
            timeline.Automatic = I(at + 32) == 1;
            list.Add(timeline);
        }
        return list;
    }

    private static SortedDictionary<int, List<float[]>> Curves(byte[] d, int curves)
    {
        int I(int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));
        float F(int at) => BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(at));
        var axes = new SortedDictionary<int, List<float[]>>();
        for (int n = 0, track = curves + 8 + I(curves + 12) + 8; n < I(curves + 16); n++, track += 16)
        {
            var axis = d[track] switch { >= 0x40 and <= 0x45 => d[track] - 0x40, >= 0x47 and <= 0x49 => d[track] - 0x41, _ => -1 };
            if (axis < 0) continue;
            var unit = axis is >= 3 and <= 5 ? MathF.PI / 180 : 1;
            axes[axis] = [.. Enumerable.Range(0, I(track + 8)).Select(k => track + I(track + 4) + k * 24).Select(k => new[] { F(k), F(k + 8) * unit, F(k + 12) * unit, F(k + 16) * unit })];
        }
        return axes;
    }

    private static Timeline Read(int id, byte[] d, int start, Dictionary<int, uint> instances)
    {
        int I(int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));
        ushort H(int at) => BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(at));
        float F(int at) => BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(at));
        var timeline = new Timeline(id, [], [], [], []);
        if (Encoding.ASCII.GetString(d, start, 4) != "TMLB") return timeline;
        var items = new Dictionary<int, (string Kind, int At)>();
        for (int n = 0, at = start + 12; n < I(start + 8); n++, at += I(at + 4)) items[H(at + 8)] = (Encoding.ASCII.GetString(d, at, 4), at);
        IEnumerable<(string Kind, int At)> List(int item, int field) => Enumerable.Range(0, I(item + field + 4)).Select(k => items[H(item + 8 + I(item + field) + k * 2)]);
        foreach (var actor in items.Values.Where(i => i.Kind == "TMAC"))
            foreach (var entry in List(actor.At, 20).SelectMany(track => List(track.At, 12)).OrderBy(e => H(e.At + 10)))
            {
                if (!instances.TryGetValue(H(actor.At + 10), out var piece)) continue;
                if (entry.Kind == "C104")
                {
                    timeline.Shows[piece] = d[entry.At + 20] != 0;
                    timeline.Fades.Add([piece, H(entry.At + 10), I(entry.At + 12), d[entry.At + 20] != 0 ? 1 : 0]);
                    if (I(entry.At + 12) > 1) timeline.Faded = Math.Max(timeline.Faded, H(entry.At + 10) + I(entry.At + 12));
                }
                else if (entry.Kind == "C082") timeline.Starts[piece] = (d[entry.At + 20], H(entry.At + 10));
                else if (entry.Kind == "C058") timeline.Effects.Add((piece, H(entry.At + 10), Begin, 0));
                else if (entry.Kind == "C019")
                {
                    timeline.Shows[piece] = d[entry.At + 20] != 0;
                    if (d[entry.At + 20] == 0) timeline.Effects.Add((piece, H(entry.At + 10), End, 0));
                }
                else if (entry.Kind == "C059") timeline.Effects.Add((piece, H(entry.At + 10), Fire, I(entry.At + 20) - 1));
                else if (entry.Kind == "C013" && items.TryGetValue(I(entry.At + 20), out var curves) && curves.Kind == "TMFC")
                {
                    timeline.Moves[piece] = curves.At;
                    timeline.Paths.Add(new(piece, H(entry.At + 10), I(entry.At + 12), Curves(d, curves.At)));
                }
                // A place it takes at once.
                else if (entry.Kind == "C018")
                    timeline.Paths.Add(new(piece, H(entry.At + 10), 0, new(Enumerable.Range(0, 9).ToDictionary(n => n, n => new List<float[]> { new[] { 0, F(entry.At + 20 + n * 4), 0, 0 } }))));
            }
        return timeline;
    }
}
