using System.Buffers.Binary;
using System.Text;
using System.Text.Json;
using Lumina;
using Lumina.Data.Files;

// AVFX effects as JSON for the page to interpret: the file's chunk tree as [name, value] pairs, with
// curve keys and model vertices decoded and every texture written as PNG beside it. What the chunks
// mean (schedulers, timelines, emitters, particles, binders) is left to web/src/vfx.
static class Vfx
{
    // Chunks whose payload is data, never nested chunks, though it can happen to parse as them.
    private static readonly HashSet<string> Leaves = ["Keys", "VDrw", "VIdx", "VNum", "VEmt", "Clip", "Tex", "Path", "SdNm"];

    public static void Run(GameData game, Options opts)
    {
        var paths = opts.Positional.SelectMany(a => a.Split(',')).Where(p => p.EndsWith(".avfx")).Distinct().ToList();
        foreach (var path in paths) foreach (var texture in One(game, path, opts)) Texture(game, texture, opts);
        WriteIndex(game, opts, []);
        Console.WriteLine($"vfx: {paths.Count} effects → {Path.Combine(opts.Out, "vfx")}");
    }

    // Writes one effect, and returns the textures it needs.
    public static List<string> One(GameData game, string path, Options opts)
    {
        var textures = new List<string>();
        if (game.GetFile(path) is not { } file) { Console.WriteLine($"  missing {path}"); return []; }
        object tree;
        try { tree = Container(file.Data, 0, file.Data.Length, textures); }
        catch (Exception e) { Console.Error.WriteLine($"  {path}: {e.Message}"); return []; }
        var target = Path.Combine(opts.Out, Path.ChangeExtension(path, ".json"));
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        File.WriteAllText(target, JsonSerializer.Serialize(tree));
        textures.ForEach(Items.Uses);
        return textures;
    }

    // Tether ids (Channeling) and head-marker ids (Lockon) to the effect files they name. absent: effects that
    // scenarios name and the game doesn't have, so the page doesn't ask for them.
    public static void WriteIndex(GameData game, Options opts, IEnumerable<string> absent)
    {
        var channeling = game.GetExcelSheet<Lumina.Excel.Sheets.Channeling>()!
            .Where(r => !r.File.IsEmpty).ToDictionary(r => r.RowId.ToString(), r => new { path = $"vfx/channeling/eff/{r.File}.avfx", width = r.WidthScale });
        var lockon = game.GetExcelSheet<Lumina.Excel.Sheets.Lockon>()!
            .Where(r => !r.IconName.IsEmpty).ToDictionary(r => r.RowId.ToString(), r => $"vfx/lockon/eff/{r.IconName}.avfx");
        var vfx = game.GetExcelSheet<Lumina.Excel.Sheets.VFX>()!
            .Where(r => !r.Location.IsEmpty).ToDictionary(r => r.RowId.ToString(), r => CommonPath(r.Location.ToString()));
        var loops = game.GetExcelSheet<Lumina.Excel.Sheets.StatusLoopVFX>()!;
        var statusLoop = game.GetExcelSheet<Lumina.Excel.Sheets.Status>()!
            .Where(s => s.VFX.RowId != 0 && loops.HasRow(s.VFX.RowId))
            .Select(s => (s.RowId, Paths: loops.GetRow(s.VFX.RowId).VFX.Where(v => v.RowId != 0 && v.IsValid && !v.Value.Location.IsEmpty)
                .Select(v => CommonPath(v.Value.Location.ToString())).ToArray()))
            .Where(x => x.Paths.Length > 0).ToDictionary(x => x.RowId.ToString(), x => x.Paths);
        Directory.CreateDirectory(Path.Combine(opts.Out, "vfx"));
        File.WriteAllText(Path.Combine(opts.Out, "vfx", "index.json"), JsonSerializer.Serialize(new { channeling, lockon, vfx, statusLoop, absent }));
    }

    // The ground markers the field-marker sheet draws, A-D then 1-4.
    public static readonly string[] Waymarks = new[] { "a", "b", "c", "d", "1", "2", "3", "4" }.Select(m => $"vfx/common/eff/fld_mark_{m}0f.avfx").ToArray();

    // The sim has no game sheets: a head marker a scenario attaches itself carries its number for a name.
    public static string Named(GameData game, string path)
        => System.Text.RegularExpressions.Regex.Match(path, @"^vfx/lockon/eff/(\d+)\.avfx$") is { Success: true } m && Resolve(game, [], [uint.Parse(m.Groups[1].Value)], [], [], []).FirstOrDefault() is { } named ? named : path;

    // The effect files that tethers, head markers, ground effects and status loops name.
    public static IEnumerable<string> Resolve(GameData game, IEnumerable<uint> tethers, IEnumerable<uint> lockons, IEnumerable<uint> ground, IEnumerable<uint> statuses, IEnumerable<uint> actions)
    {
        var actionSheet = game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!;
        foreach (var id in actions)
            if (actionSheet.GetRowOrDefault(id) is { } a)
                foreach (var omen in new[] { a.Omen, a.OmenAlt })
                    if (omen.RowId != 0 && omen.IsValid && OmenPath(omen.Value.Path.ToString()) is { } p) yield return p;
        var channeling = game.GetExcelSheet<Lumina.Excel.Sheets.Channeling>()!;
        var lockon = game.GetExcelSheet<Lumina.Excel.Sheets.Lockon>()!;
        var vfx = game.GetExcelSheet<Lumina.Excel.Sheets.VFX>()!;
        var status = game.GetExcelSheet<Lumina.Excel.Sheets.Status>()!;
        var loops = game.GetExcelSheet<Lumina.Excel.Sheets.StatusLoopVFX>()!;
        foreach (var id in tethers) if (channeling.GetRowOrDefault(id) is { } r && !r.File.IsEmpty) yield return $"vfx/channeling/eff/{r.File}.avfx";
        foreach (var id in lockons) if (lockon.GetRowOrDefault(id) is { } r && !r.IconName.IsEmpty) yield return $"vfx/lockon/eff/{r.IconName}.avfx";
        foreach (var id in ground) if (vfx.GetRowOrDefault(id) is { } r && !r.Location.IsEmpty) yield return CommonPath(r.Location.ToString());
        foreach (var id in statuses)
            if (status.GetRowOrDefault(id) is { } s && loops.GetRowOrDefault(s.VFX.RowId) is { } loop)
                foreach (var v in loop.VFX) if (v.RowId != 0 && v.IsValid && !v.Value.Location.IsEmpty) yield return CommonPath(v.Value.Location.ToString());
    }

    // The Omen sheet names a bare file under vfx/omen/eff, or rarely a whole path.
    public static string? OmenPath(string raw)
        => string.IsNullOrWhiteSpace(raw) ? null : (raw.Contains('/') ? raw : $"vfx/omen/eff/{raw}") + (raw.EndsWith(".avfx") ? "" : ".avfx");

    // The VFX sheet names effects kept with the common ones.
    public static string CommonPath(string location) => $"vfx/common/eff/{location}.avfx";

    private static List<object> Container(byte[] d, int off, int end, List<string> textures)
    {
        var list = new List<object>();
        while (off + 8 <= end)
        {
            var name = Name(d, off);
            var size = (int)BinaryPrimitives.ReadUInt32LittleEndian(d.AsSpan(off + 4));
            var body = off + 8;
            if (body + size > end) throw new InvalidDataException($"chunk {name} overruns its parent");
            list.Add(new object[] { name, Value(d, name, body, size, textures) });
            off = (body + size + 3) & ~3;
        }
        return list;
    }

    private static object Value(byte[] d, string name, int at, int size, List<string> textures)
    {
        var span = d.AsSpan(at, size);
        switch (name)
        {
            case "Keys": return Keys(span);
            case "VDrw": return Vertices(span);
            case "VIdx": return Enumerable.Range(0, size / 2).Select(i => (int)BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(at + i * 2))).ToArray();
            case "Tex":
            case "Path":
            case "SdNm":
                var text = Encoding.UTF8.GetString(span).TrimEnd('\0');
                if (name == "Tex" && text.Length > 0) textures.Add(text);
                if (name == "SdNm" && text.EndsWith(".scd")) Items.Uses(text);
                return text;
        }
        if (size == 1) return span[0];
        if (size == 4)
        {
            // A small magnitude is an int or enum; anything else is a float's bit pattern.
            var i = BinaryPrimitives.ReadInt32LittleEndian(span);
            return Math.Abs((long)i) < (1 << 20) ? i : Math.Round(BinaryPrimitives.ReadSingleLittleEndian(span), 6);
        }
        if (!Leaves.Contains(name) && size >= 8 && ParsesAsChunks(d, at, at + size)) return Container(d, at, at + size, textures);
        return Convert.ToBase64String(span);
    }

    // Each key: frame, interpolation type, then X, Y, Z (a scalar curve keeps its value in Z).
    private static double[][] Keys(ReadOnlySpan<byte> s)
    {
        var keys = new double[s.Length / 16][];
        for (var k = 0; k < keys.Length; k++)
        {
            var b = s[(k * 16)..];
            keys[k] = [BinaryPrimitives.ReadUInt16LittleEndian(b), BinaryPrimitives.ReadUInt16LittleEndian(b[2..]),
                Math.Round(BinaryPrimitives.ReadSingleLittleEndian(b[4..]), 6), Math.Round(BinaryPrimitives.ReadSingleLittleEndian(b[8..]), 6),
                Math.Round(BinaryPrimitives.ReadSingleLittleEndian(b[12..]), 6)];
        }
        return keys;
    }

    // 36-byte vertices: half4 position, byte4 normal, byte4 tangent, byte4 colour, half4 UV, half4 UV.
    private static object Vertices(ReadOnlySpan<byte> s)
    {
        var n = s.Length / 36;
        var pos = new float[n * 3]; var nrm = new float[n * 3]; var col = new float[n * 4]; var layouts = new float[n * 8];
        for (var i = 0; i < n; i++)
        {
            var v = s[(i * 36)..];
            for (var c = 0; c < 3; c++) pos[i * 3 + c] = R((float)BinaryPrimitives.ReadHalfLittleEndian(v[(c * 2)..]));
            for (var c = 0; c < 3; c++) nrm[i * 3 + c] = R(v[8 + c] / 127.5f - 1);
            for (var c = 0; c < 4; c++) col[i * 4 + c] = R(v[16 + c] / 255f);
            for (var c = 0; c < 8; c++) layouts[i * 8 + c] = R((float)BinaryPrimitives.ReadHalfLittleEndian(v[(20 + c * 2)..]));
        }
        // Four texture layouts, one per UV set. Most models repeat the first in all; then the last two go.
        var plain = Enumerable.Range(0, n * 8).All(i => MathF.Abs(layouts[i] - layouts[i - i % 8 + i % 2]) < 0.01f);
        var uv = plain ? layouts.Where((_, i) => i % 8 < 4).ToArray() : layouts;
        return new { pos, nrm, col, uv };
    }

    private static float R(float f) => MathF.Round(f, 4);

    public static void Texture(GameData game, string path, Options opts)
    {
        var target = Path.Combine(opts.Out, Path.ChangeExtension(path, ".png"));
        try
        {
            var tex = game.GetFile<TexFile>(path);
            if (tex is null) { Console.WriteLine($"  missing {path}"); return; }
            var (bgra, w, h) = Png.Downscale(WithClearTexels(tex), tex.Header.Width, tex.Header.Height, opts.MaxTexture);
            // UNVERIFIED: an alpha-only texture is a mask the particle colours. An opaque one stays
            // opaque: a particle that wants its brightness as alpha says so (bC2A).
            if (Enumerable.Range(0, w * h).All(i => bgra[i * 4] == 0 && bgra[i * 4 + 1] == 0 && bgra[i * 4 + 2] == 0))
                for (var i = 0; i < w * h; i++) bgra[i * 4] = bgra[i * 4 + 1] = bgra[i * 4 + 2] = 255;
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.WriteAllBytes(target, Png.FromBgra(bgra, w, h));
        }
        catch (Exception e) { Console.Error.WriteLine($"  texture {path}: {e.Message}"); }
    }

    // DXT1 marks a texel clear by its block's colour order and the fourth index. Lumina decodes it as opaque
    // black, which gave the tethers drawn with one a black band.
    private static byte[] WithClearTexels(TexFile tex)
    {
        var bgra = tex.ImageData;
        if (tex.Header.Format != TexFile.TextureFormat.BC1) return bgra;
        int w = tex.Header.Width, h = tex.Header.Height, blocks = (w + 3) / 4;
        var data = tex.Data.AsSpan(BinaryPrimitives.ReadInt32LittleEndian(tex.Data.AsSpan(28)));
        for (var y = 0; y < h; y++)
        for (var x = 0; x < w; x++)
        {
            var block = data[((y / 4 * blocks + x / 4) * 8)..];
            if (BinaryPrimitives.ReadUInt16LittleEndian(block) > BinaryPrimitives.ReadUInt16LittleEndian(block[2..])) continue;
            if ((block[4 + y % 4] >> (x % 4 * 2) & 3) == 3) bgra[(y * w + x) * 4 + 3] = 0;
        }
        return bgra;
    }

    private static string Name(byte[] d, int off)
    {
        Span<byte> b = stackalloc byte[4];
        for (var i = 0; i < 4; i++) b[i] = d[off + 3 - i];
        return Encoding.ASCII.GetString(b).Trim('\0', ' ');
    }

    private static bool ParsesAsChunks(byte[] d, int off, int end)
    {
        while (off < end)
        {
            if (off + 8 > end) return false;
            for (var i = 0; i < 4; i++) { var c = d[off + i]; if (c != 0 && c != ' ' && !char.IsAsciiLetterOrDigit((char)c)) return false; }
            var size = BinaryPrimitives.ReadUInt32LittleEndian(d.AsSpan(off + 4));
            if (off + 8 + size > end) return false;
            off = (int)((off + 8 + size + 3) & ~3);
        }
        return true;
    }
}
