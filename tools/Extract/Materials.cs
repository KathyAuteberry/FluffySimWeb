using System.Numerics;
using Lumina;
using Lumina.Data.Files;

// A material's base colour as one texture. Character gear keeps its colour in the material's
// colour table, picked per pixel by the id map (or, for legacy gear, the normal map's alpha), so
// that colour is baked into the diffuse here. Specular, emissive and dye are not modelled.
static class Materials
{
    public sealed record Baked(byte[]? Png, bool Cutout, string Key, Vector4? Factor, string? Shader = null);

    private static readonly Dictionary<string, Baked> cache = new();

    public static Baked Bake(GameData game, string materialPath, int maxTexture)
    {
        if (cache.TryGetValue(materialPath, out var hit)) return hit;
        return cache[materialPath] = BakeUncached(game, materialPath, maxTexture);
    }

    private static Baked BakeUncached(GameData game, string materialPath, int maxTexture)
    {
        var raw = game.GetFile(materialPath)?.Data;
        if (raw is null) return new(null, false, materialPath, null);
        var mtrl = Parse(raw);
        return BakeTextures(game, materialPath, mtrl, maxTexture) with { Shader = mtrl.Shader };
    }

    private static Baked BakeTextures(GameData game, string materialPath, Mtrl mtrl, int maxTexture)
    {
        string? Find(params string[] suffixes) => mtrl.Textures.FirstOrDefault(t => suffixes.Any(t.EndsWith));
        var diffusePath = Find("_d.tex", "_base.tex")
                          ?? mtrl.Textures.FirstOrDefault(t => !new[] { "_n.tex", "_norm.tex", "_s.tex", "_m.tex", "_mask.tex", "_id.tex" }.Any(t.EndsWith) && !t.Contains("dummy"));
        var character = mtrl.Shader.StartsWith("character");
        var indexPath = !character ? null : Find("_id.tex") is { } id && mtrl.Shader == "character.shpk" ? id : Find("_n.tex", "_norm.tex");
        var useTable = character && mtrl.Table is not null && indexPath is not null;

        if (mtrl.Shader == "hair.shpk") return new(null, false, materialPath, new Vector4(0.32f, 0.22f, 0.16f, 1f));
        if (diffusePath is null && !useTable) return new(null, false, materialPath, null);

        var diffuse = diffusePath is null ? null : Texture(game, diffusePath, maxTexture);
        var index = useTable ? Texture(game, indexPath!, maxTexture) : null;
        var (w, h) = diffuse is { } d ? (d.W, d.H) : (index!.Value.W, index!.Value.H);
        var outBgra = new byte[w * h * 4];
        var transparent = 0;
        for (var y = 0; y < h; y++)
        for (var x = 0; x < w; x++)
        {
            var o = (y * w + x) * 4;
            Vector4 c = diffuse is { } dd ? Sample(dd, x * dd.W / w, y * dd.H / h) : Vector4.One;
            if (useTable)
            {
                var ix = index!.Value;
                var px = Sample(ix, x * ix.W / w, y * ix.H / h);
                var key = mtrl.Shader == "character.shpk" ? px.Z /* red, BGRA order */ : px.W;
                var row = Row(mtrl, key);
                c = new Vector4(c.X * row.X, c.Y * row.Y, c.Z * row.Z, c.W);
                if (diffuse is null) c.W = 1;
            }
            outBgra[o] = (byte)Math.Clamp(c.X * 255, 0, 255);
            outBgra[o + 1] = (byte)Math.Clamp(c.Y * 255, 0, 255);
            outBgra[o + 2] = (byte)Math.Clamp(c.Z * 255, 0, 255);
            outBgra[o + 3] = (byte)Math.Clamp(c.W * 255, 0, 255);
            if (outBgra[o + 3] < 128) transparent++;
        }
        var cutout = transparent > w * h / 50;
        return new(Png.FromBgra(outBgra, w, h), cutout, materialPath, null);
    }

    // BGRA channels as 0..1, in the order they sit in memory (X = blue, Z = red).
    private static Vector4 Sample((byte[] Bgra, int W, int H) t, int x, int y)
    {
        var o = (Math.Min(y, t.H - 1) * t.W + Math.Min(x, t.W - 1)) * 4;
        return new Vector4(t.Bgra[o], t.Bgra[o + 1], t.Bgra[o + 2], t.Bgra[o + 3]) / 255f;
    }

    // The table's diffuse, BGR to match the texel order. The table stores colour squared.
    private static Vector3 Row(Mtrl m, float key)
    {
        var rows = m.Table!.Length;
        var pair = Math.Clamp((int)MathF.Round(key * 15f), 0, 15);
        var r = m.Table[rows == 32 ? pair * 2 : pair];
        return new Vector3(MathF.Sqrt(MathF.Max(0, r.Z)), MathF.Sqrt(MathF.Max(0, r.Y)), MathF.Sqrt(MathF.Max(0, r.X)));
    }

    private static readonly Dictionary<string, (byte[] Bgra, int W, int H)?> textures = new();

    private static (byte[] Bgra, int W, int H)? Texture(GameData game, string path, int max)
    {
        if (textures.TryGetValue(path, out var t)) return t;
        try
        {
            var file = game.GetFile<TexFile>(path);
            t = file is null ? null : Png.Downscale(file.ImageData, file.Header.Width, file.Header.Height, max);
        }
        catch (Exception e) { Console.Error.WriteLine($"  texture {path}: {e.Message}"); t = null; }
        return textures[path] = t;
    }

    public sealed record Mtrl(string Shader, string[] Textures, Vector3[]? Table);

    public static Mtrl Parse(byte[] d)
    {
        var dataSetSize = BitConverter.ToUInt16(d, 6);
        var stringSize = BitConverter.ToUInt16(d, 8);
        var shaderOffset = BitConverter.ToUInt16(d, 10);
        int texCount = d[12], uvCount = d[13], colorSetCount = d[14], additional = d[15];
        var stringsAt = 16 + (texCount + uvCount + colorSetCount) * 4;
        string Str(int offset)
        {
            var at = stringsAt + offset;
            var end = Array.IndexOf(d, (byte)0, at);
            return System.Text.Encoding.UTF8.GetString(d, at, end - at);
        }
        var textures = Enumerable.Range(0, texCount).Select(i => Str(BitConverter.ToUInt16(d, 16 + i * 4))).ToArray();
        var dataAt = stringsAt + stringSize + additional;
        Vector3[]? table = null;
        int rows = dataSetSize >= 2048 ? 32 : dataSetSize >= 512 ? 16 : 0;
        if (rows > 0)
        {
            var rowBytes = rows == 32 ? 64 : 32;
            table = new Vector3[rows];
            for (var r = 0; r < rows; r++)
            {
                var at = dataAt + r * rowBytes;
                table[r] = new Vector3((float)BitConverter.ToHalf(d, at), (float)BitConverter.ToHalf(d, at + 2), (float)BitConverter.ToHalf(d, at + 4));
            }
        }
        return new(Str(shaderOffset), textures, table);
    }
}
