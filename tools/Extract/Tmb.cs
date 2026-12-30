using System.Buffers.Binary;
using System.Text;
using System.Text.Json;
using Lumina;

// Action timelines (TMB): the effects an action starts when its cast begins, when it is released
// and where it hits. Writes vfx/actions.json (action → cast effect and timeline keys) and
// vfx/tmb.json (timeline file → its C012 effect entries), and returns the effect files they name.
static class Tmb
{
    // A C012 entry: the effect starts at Time (frames at 30/s, UNVERIFIED) and is held Duration frames.
    // Bind origin: 0 default, 1 caster, 2 target. Bind point -1 is the actor's own root.
    public sealed record Fx(int Time, int Duration, string Path, int Origin, int Bind, int Origin2, int Bind2, float[] Scale, float[] Rotation, float[] Position);

    // A C063 entry: from Time (frames) the file's sound plays.
    public sealed record Sound(int Time, string Path);

    public sealed record ActionFx(string? CastVfx, string? Cast, string? Release, string? Hit, int? Extra);

    // A C094 entry: from Time the actor fades over Frames from one visibility to another (0 gone, 1 shown).
    public sealed record Fade(int Time, int Frames, float From, float To);

    public static List<Fx> Read(byte[] d) => Read(d, 0);

    // A PAP's animations each carry their own timeline (a TMLB after the Havok data), in the
    // order of the PAP's animation list.
    public static List<List<Fx>> FromPap(byte[] pap)
    {
        var count = BinaryPrimitives.ReadUInt16LittleEndian(pap.AsSpan(0x08));
        var list = new List<List<Fx>>();
        var at = BinaryPrimitives.ReadInt32LittleEndian(pap.AsSpan(0x16));
        while (list.Count < count && at + 8 <= pap.Length)
        {
            at = pap.AsSpan(at).IndexOf("TMLB"u8) is var k and >= 0 ? at + k : -1;
            if (at < 0) break;
            list.Add(Read(pap, at));
            at += Math.Max(8, BinaryPrimitives.ReadInt32LittleEndian(pap.AsSpan(at + 4)));
        }
        return list;
    }

    private static List<Fx> Read(byte[] d, int start)
    {
        var list = new List<Fx>();
        var end = Math.Min(d.Length, start + BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(start + 4)));
        for (var at = start + 12; at + 8 <= end;)
        {
            var magic = Encoding.ASCII.GetString(d, at, 4);
            var size = BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at + 4));
            if (size <= 0) break;
            if (magic == "C012" && size >= 0x48)
            {
                int I(int o) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at + o));
                short H(int o) => BinaryPrimitives.ReadInt16LittleEndian(d.AsSpan(at + o));
                list.Add(new Fx(H(10), I(12), Str(d, at + 8 + I(20)), (sbyte)d[at + 24], H(26), (sbyte)d[at + 28], H(30),
                    Floats(d, at, 32, 1), Floats(d, at, 40, 0), Floats(d, at, 48, 0)));
            }
            at += size;
        }
        return list;
    }

    // The animation a timeline plays (C010), as a PAP names it: cbbm_sp_b_1. Clip names all begin with cb and
    // two letters more.
    public static string? Clip(byte[] d) => System.Text.RegularExpressions.Regex.Match(Encoding.Latin1.GetString(d), @"cb[a-z]{2}_[a-z0-9_]+(?=\0)") is { Success: true } m ? m.Value : null;

    public static List<Sound> SoundsOf(byte[] d) => SoundsOf(d, 0);

    private static List<Sound> SoundsOf(byte[] d, int start)
    {
        var list = new List<Sound>();
        var end = Math.Min(d.Length, start + BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(start + 4)));
        for (var at = start + 12; at + 8 <= end;)
        {
            var size = BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at + 4));
            if (size <= 0) break;
            if (Encoding.ASCII.GetString(d, at, 4) == "C063" && size >= 0x18
                && Str(d, at + 8 + BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at + 20))) is var path && path.EndsWith(".scd"))
                list.Add(new Sound(BinaryPrimitives.ReadInt16LittleEndian(d.AsSpan(at + 10)), path));
            at += size;
        }
        return list;
    }

    // A C187 entry: from Time a part of the actor's model shows (or hides) for Frames.
    public sealed record Part(int Time, int Frames, int Number, bool Shown);

    private static List<Part> Parts(byte[] d)
    {
        var list = new List<Part>();
        for (var at = 0; (at = d.AsSpan(at).IndexOf("C187"u8) is var next and >= 0 ? at + next : -1) >= 0; at += 4)
        {
            if (at + 0x20 > d.Length) break;
            int I(int o) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at + o));
            list.Add(new Part(BinaryPrimitives.ReadInt16LittleEndian(d.AsSpan(at + 10)), I(12), I(20), d[at + 24] == 0));
        }
        return list;
    }

    // The actor's own: a timeline may move others too, whose tracks follow and begin at their own start.
    private static List<Fade> Fades(byte[] d)
    {
        var list = new List<Fade>();
        var end = Math.Min(d.Length, BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(4)));
        for (var at = 12; at + 8 <= end;)
        {
            var size = BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at + 4));
            if (size <= 0) break;
            if (Encoding.ASCII.GetString(d, at, 4) == "C094" && size >= 0x1C && (list.Count == 0 || BinaryPrimitives.ReadInt16LittleEndian(d.AsSpan(at + 10)) >= list[^1].Time))
                list.Add(new Fade(BinaryPrimitives.ReadInt16LittleEndian(d.AsSpan(at + 10)), BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at + 12)),
                    BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(at + 20)), BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(at + 24))));
            at += size;
        }
        return list;
    }

    private static string Str(byte[] d, int at)
    {
        var e = at;
        while (e < d.Length && d[e] != 0) e++;
        return Encoding.UTF8.GetString(d, at, e - at);
    }

    private static float[] Floats(byte[] d, int item, int field, float fallback)
    {
        var off = BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(item + field));
        var count = BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(item + field + 4));
        if (count != 3 || off == 0) return [fallback, fallback, fallback];
        return Enumerable.Range(0, 3).Select(i => MathF.Round(BinaryPrimitives.ReadSingleLittleEndian(d.AsSpan(item + 8 + off + i * 4)), 4)).ToArray();
    }

    public static IEnumerable<string> Run(GameData game, Options opts, IEnumerable<uint> actions, IEnumerable<uint> timelines, IEnumerable<string> skeletons)
    {
        var sheet = game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!;
        var table = new SortedDictionary<string, ActionFx>();
        var keys = new SortedSet<string>();
        foreach (var id in actions)
        {
            if (sheet.GetRowOrDefault(id) is not { } a) continue;
            var cast = a.AnimationStart.ValueNullable?.Name.ValueNullable?.Key.ToString();
            var castVfx = a.VFX.ValueNullable?.VFX.ValueNullable?.Location.ToString();
            var release = a.AnimationEnd.ValueNullable?.Key.ToString();
            var hit = a.ActionTimelineHit.ValueNullable?.Key.ToString();
            var fx = new ActionFx(string.IsNullOrEmpty(castVfx) ? null : Vfx.CommonPath(castVfx), Blank(cast), Blank(release), Blank(hit), a.ExtraCastTime100ms is var extra and not 0 ? extra : null);
            table[id.ToString()] = fx;
            foreach (var k in new[] { fx.Cast, fx.Release, fx.Hit }) if (k is not null) keys.Add(k);
        }
        // Timelines a scenario plays on an actor by number: bosses leaving and coming back.
        var played = new SortedDictionary<string, string>();
        var fades = new SortedDictionary<string, List<Fade>>();
        var parts = new SortedDictionary<string, List<Part>>();
        var rows = game.GetExcelSheet<Lumina.Excel.Sheets.ActionTimeline>()!;
        foreach (var id in timelines)
        {
            if (Blank(rows.GetRowOrDefault(id)?.Key.ToString()) is not { } key) continue;
            foreach (var path in key.Contains("[SKL_ID]") ? skeletons.Select(s => TmbPath(key, s)) : [TmbPath(key, "")])
            {
                if (game.GetFile(path) is { } f && Fades(f.Data) is { Count: > 0 } list) fades[path] = list;
            }
            played[id.ToString()] = key;
            keys.Add(key);
        }
        foreach (var key in table.Values.Select(v => v.Release).OfType<string>().Distinct())
            foreach (var path in key.Contains("[SKL_ID]") ? skeletons.Select(s => TmbPath(key, s)) : [TmbPath(key, "")])
                if (game.GetFile(path) is { } f && Fades(f.Data) is { Count: > 0 } list) fades[path] = list;
        var files = new SortedDictionary<string, List<Fx>>();
        var sounds = new SortedDictionary<string, List<Sound>>();
        foreach (var key in keys)
            foreach (var path in key.Contains("[SKL_ID]") ? skeletons.Select(s => TmbPath(key, s)) : [TmbPath(key, "")])
                if (game.GetFile(path) is { } f)
                    try { if (Parts(f.Data) is { Count: > 0 } switched) parts[path] = switched; if (Read(f.Data) is { Count: > 0 } list) files[path] = list; if (SoundsOf(f.Data) is { Count: > 0 } heard) sounds[path] = heard; }
                    catch (Exception e) { Console.Error.WriteLine($"  tmb {path}: {e.Message}"); }
        var dir = Path.Combine(opts.Out, "vfx");
        Directory.CreateDirectory(dir);
        var json = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull };
        File.WriteAllText(Path.Combine(dir, "actions.json"), JsonSerializer.Serialize(table, json));
        File.WriteAllText(Path.Combine(dir, "tmb.json"), JsonSerializer.Serialize(files, json));
        File.WriteAllText(Path.Combine(dir, "played.json"), JsonSerializer.Serialize(new { played, fades, parts, states = game.GetExcelSheet<Lumina.Excel.Sheets.BNpcState>()!.Where(r => r.ModelState != 0).ToDictionary(r => r.RowId.ToString(), r => r.ModelState) }, json));
        File.WriteAllText(Path.Combine(dir, "sounds.json"), JsonSerializer.Serialize(sounds, json));
        Console.WriteLine($"tmb: {table.Count} actions, {files.Count} timelines with effects");
        return table.Values.Select(v => v.CastVfx).OfType<string>().Concat(files.Values.SelectMany(l => l.Select(x => x.Path))).Where(p => p.EndsWith(".avfx")).Distinct();
    }

    // The effects and sounds that these actions and timelines start on actors with these skeletons.
    public static IEnumerable<string> Starts(GameData game, IEnumerable<uint> actions, IEnumerable<uint> timelines, IReadOnlyCollection<string> skeletons)
    {
        var keys = new SortedSet<string>();
        void Add(string? key) { if (Blank(key) is { } k) keys.Add(k); }
        foreach (var id in actions)
        {
            if (game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!.GetRowOrDefault(id) is not { } a) continue;
            if (Blank(a.VFX.ValueNullable?.VFX.ValueNullable?.Location.ToString()) is { } own) yield return Vfx.CommonPath(own);
            Add(a.AnimationStart.ValueNullable?.Name.ValueNullable?.Key.ToString());
            Add(a.AnimationEnd.ValueNullable?.Key.ToString());
            Add(a.ActionTimelineHit.ValueNullable?.Key.ToString());
        }
        foreach (var id in timelines) Add(game.GetExcelSheet<Lumina.Excel.Sheets.ActionTimeline>()!.GetRowOrDefault(id)?.Key.ToString());
        foreach (var path in keys.SelectMany(key => key.Contains("[SKL_ID]") ? skeletons.Select(s => TmbPath(key, s)) : [TmbPath(key, "")]))
        {
            if (!started.TryGetValue(path, out var found)) started[path] = found = game.GetFile(path) is { } f ? [.. Read(f.Data).Select(x => x.Path).Concat(SoundsOf(f.Data).Select(x => x.Path))] : [];
            foreach (var p in found) yield return p;
        }
    }

    private static readonly Dictionary<string, string[]> started = [];

    public static string TmbPath(string key, string skeleton) => $"chara/action/{key.Replace("[SKL_ID]", skeleton)}.tmb";

    private static string? Blank(string? s) => string.IsNullOrEmpty(s) ? null : s;
}
