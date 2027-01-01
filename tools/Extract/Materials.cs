using System.Numerics;
using Lumina;
using Lumina.Data.Files;

// A material's base colour as one texture. Character gear keeps its colour in the material's
// colour table, picked per pixel by the id map (or, for legacy gear, the normal map's alpha), so
// that colour is baked into the diffuse here. Specular is baked in only roughly, dye not at all.
static class Materials
{
    public sealed record Baked(byte[]? Png, bool Cutout, string Key, Vector4? Factor, string? Shader = null,
        IReadOnlyDictionary<string, float[]>? Constants = null, byte[]? Mask = null, byte[]? Second = null, byte[]? Normal = null, bool OneSided = false);

    // The shader constants the page applies, by name. IDs are CRC32s of the names.
    private static readonly Dictionary<uint, string> Named = new()
    {
        [0x2C2A34DD] = "diffuse", // g_DiffuseColor
        [0x38A64362] = "emissive", // g_EmissiveColor
        [0x3F8AC211] = "multiDiffuse", // g_MultiDiffuseColor
        [0xAA676D0F] = "multiEmissive", // g_MultiEmissiveColor
        [0xA5D02C52] = "uvScale", // g_ColorUVScale: the first layer's, then the second's
        [0xBB99CF76] = "uvBase", // g_NormalUVScale
        [0x9A696A17] = "scroll", // bguvscroll.shpk: UNVERIFIED, read as each layer's scroll in texture widths a second
        [0xB5545FBB] = "normalScale", // g_NormalScale
        [0xEEF5665F] = "mirror", // crystal.shpk: how much of its colour is its surroundings
        [0xD27C58B9] = "color", // lightshaft.shpk's tint, verticalfog.shpk's for its even part, with the most it covers
        [0x5926A043] = "shaftU", // lightshaft.shpk: the axes, in the piece's own frame, that lay its second texture over the world
        [0xC02FF1F9] = "shaftV",
        [0x14D8E13D] = "shaftScroll", // and how that glides
        [0x17A52926] = "shaftNear", // lightshaft.shpk: fades out near the camera
        [0x71DBDA81] = "shaftFacing", // lightshaft.shpk: 1 shows it from every side alike, 0 only face on
        [0x35DC0B6F] = "cloudColor", // verticalfog.shpk, all below
        [0x72181E22] = "cloudScroll",
        [0xBCBA70E1] = "fogDensity",
        [0x94B40EEE] = "fogFalloff",
        [0xD04CB491] = "cloudDensity",
        [0xA9295FEF] = "cloudDepth",
        [0x0A00B0A1] = "cloudSpread",
        [0xBFCC6602] = "cloudScale",
    };

    // The shader's flags behind a material's tables: 0x1 hides back faces, 0x10 draws it see-through.
    public static uint Flags(byte[] raw)
    {
        ushort At(int at) => BitConverter.ToUInt16(raw, at);
        var tables = 16 + 4 * (raw[12] + raw[13] + raw[14]) + At(8) + raw[15] + At(6);
        return BitConverter.ToUInt32(raw, tables + 8);
    }

    private static readonly Dictionary<string, Baked> cache = new();

    // Between items: what only the last one used must not add up over a whole extraction in a browser.
    public static void Forget() { cache.Clear(); textures.Clear(); decoded.Clear(); decodedBytes = 0; }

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
        // A light shaft shows its two textures multiplied; with one, that one twice.
        byte[]? mask = null;
        if (mtrl.Shader == "lightshaft.shpk" && mtrl.Textures.Length > 1 && Texture(game, mtrl.Textures[1], maxTexture) is { } m)
            mask = Png.FromBgra(m.Bgra, m.W, m.H);
        var constants = Constants(game, materialPath, mtrl.Shader);
        // A background material glows by its picture squared, its emissive colour and its mask texture's alpha
        // (bg.shpk). Written grey, alpha in every channel; a full mask changes nothing and is left out.
        // UNVERIFIED for bguvscroll.shpk, which the page draws by eye: only a sparse mask glows there.
        if (mtrl.Shader is "bg.shpk" or "bguvscroll.shpk" && constants?.GetValueOrDefault("emissive") is { } e && e.Any(v => v > 0)
            && mtrl.Textures.FirstOrDefault(t => t.EndsWith("_s.tex")) is { } spec && Texture(game, spec, maxTexture) is { } s
            && Coverage(s.Bgra) < (mtrl.Shader == "bg.shpk" ? 0.99f : 0.25f))
        {
            var grey = new byte[s.Bgra.Length];
            for (var i = 0; i < grey.Length; i += 4) grey[i] = grey[i + 1] = grey[i + 2] = grey[i + 3] = s.Bgra[i + 3];
            mask = Png.FromBgra(grey, s.W, s.H);
        }
        // A layered material's second colour texture; without one, both layers show the first.
        byte[]? second = null;
        if (constants?.ContainsKey("layers") == true && mtrl.Textures.Where(t => t.EndsWith("_d.tex")).Skip(1).FirstOrDefault() is { } d && Texture(game, d, maxTexture) is { } t2)
            second = Png.FromBgra(t2.Bgra, t2.W, t2.H);
        // crystal.shpk (ice, mirrors) shows a cube picture of its surroundings, in the colour of its
        // emissive constant. Written as the six faces below each other: +X, -X, +Y, -Y, +Z, -Z.
        if (mtrl.Shader == "crystal.shpk" && mtrl.Textures.FirstOrDefault(t => t.EndsWith("_e.tex")) is { } env && Cube(game, env) is { } faces)
            second = Png.FromBgra(faces.Bgra, faces.W, faces.H);
        byte[]? normal = null;
        if (mtrl.Shader == "crystal.shpk" && mtrl.Textures.FirstOrDefault(t => t.EndsWith("_n.tex")) is { } bumps && Texture(game, bumps, maxTexture) is { } n)
            normal = Png.FromBgra(Upright(n.Bgra), n.W, n.H);
        var baked = BakeTextures(game, materialPath, mtrl, maxTexture);
        return baked with { Shader = mtrl.Shader, Constants = constants, Mask = mask ?? baked.Mask, Second = second, Normal = normal,
            // Arenas lay pieces face down over others: seen from above they are not there.
            OneSided = materialPath.StartsWith("bg") && (Flags(raw) & 1) != 0 };
    }

    // The game reads two directions of a normal map (red, green) and works out the third.
    private static byte[] Upright(byte[] bgra)
    {
        var full = (byte[])bgra.Clone();
        for (var i = 0; i < full.Length; i += 4)
        {
            float x = full[i + 2] / 255f - 0.5f, y = full[i + 1] / 255f - 0.5f;
            full[i] = (byte)MathF.Round(255 * (0.5f + MathF.Sqrt(MathF.Max(0.25f - x * x - y * y, 0))));
            full[i + 3] = 255;
        }
        return full;
    }

    private static (byte[] Bgra, int W, int H)? Cube(GameData game, string path)
    {
        try
        {
            if (game.GetFile<TexFile>(path) is not { } file || !file.Header.Type.HasFlag(TexFile.Attribute.TextureTypeCube)) return null;
            int size = file.Header.Width, bytes = size * size * 4;
            var all = new byte[bytes * 6];
            for (var face = 0; face < 6; face++)
                file.TextureBuffer.Filter(0, face, TexFile.TextureFormat.B8G8R8A8).RawData.AsSpan(0, bytes).CopyTo(all.AsSpan(face * bytes));
            return (all, size, size * 6);
        }
        catch (Exception e) { Console.Error.WriteLine($"  cube {path}: {e.Message}"); return null; }
    }

    private static float Coverage(byte[] bgra)
    {
        long sum = 0;
        for (var i = 3; i < bgra.Length; i += 4) sum += bgra[i];
        return sum / 255f / (bgra.Length / 4);
    }

    private static Dictionary<string, float[]>? Constants(GameData game, string materialPath, string shader)
    {
        try
        {
            var m = game.GetFile<Lumina.Data.Files.MtrlFile>(materialPath);
            if (m is null) return null;
            var found = new Dictionary<string, float[]>();
            foreach (var c in m.Constants)
                if (Named.TryGetValue(c.ConstantId, out var name) && c.ValueOffset / 4 + c.ValueSize / 4 <= m.ShaderValues.Length)
                    found[name] = m.ShaderValues.Skip(c.ValueOffset / 4).Take(c.ValueSize / 4).ToArray();
            // bg.shpk: the vertices' colours, less a half, are added to the picture.
            if (m.ShaderKeys.Any(k => k.Category == 0x4F4F0636 && k.Value == 0xBD94649A)) found["painted"] = [1];
            // GetValues = GetMultiValues: two layers, each with its own texture layout and colour. UNVERIFIED: what sets
            // the second value apart; Omega Protocol's golden rings have it, and their gold is their second picture.
            if (m.ShaderKeys.Any(k => k.Category == 0xB616DC5A && k.Value is 0x1DF2985C or 0xE49AD72B)) found["layers"] = [2];
            else { found.Remove("multiDiffuse"); found.Remove("multiEmissive"); }
            // bg.shpk lays its colour pictures by the normal maps' scale times their own.
            if (found.Remove("uvBase", out var under) && shader == "bg.shpk") found["uvScale"] = [.. found.GetValueOrDefault("uvScale", [1, 1, 1, 1]).Zip(under, (x, y) => x * y)];
            if (found.TryGetValue("uvScale", out var scale) && scale.All(v => v == 1)) found.Remove("uvScale");
            return found.Count > 0 ? found : null;
        }
        catch (Exception) { return null; } // Lumina misreads some newer character materials; they carry their colour in the table.
    }

    private static Baked BakeTextures(GameData game, string materialPath, Mtrl mtrl, int maxTexture)
    {
        string? Find(params string[] suffixes) => mtrl.Textures.FirstOrDefault(t => suffixes.Any(t.EndsWith));
        var diffusePath = mtrl.Shader is "lightshaft.shpk" or "verticalfog.shpk" ? mtrl.Textures.FirstOrDefault() : Find("_d.tex", "_base.tex")
                          ?? mtrl.Textures.FirstOrDefault(t => !new[] { "_n.tex", "_norm.tex", "_s.tex", "_m.tex", "_mask.tex", "_id.tex" }.Any(t.EndsWith) && !t.Contains("dummy") && !t.EndsWith("_e.tex"));
        var character = mtrl.Shader.StartsWith("character");
        // id_16.tex names one row for a whole material.
        var idPath = character ? Find("_id.tex", "/id_16.tex") : null;
        var indexPath = !character ? null : idPath ?? Find("_n.tex", "_norm.tex");
        var useTable = character && mtrl.Table is not null && indexPath is not null;

        if (mtrl.Shader == "hair.shpk") return BakeHair(game, materialPath, Find("_norm.tex", "_n.tex"), Find("_mask.tex", "_m.tex"), maxTexture);
        if (diffusePath is null && !useTable) return new(null, false, materialPath, null);

        var diffuse = diffusePath is null ? null : Texture(game, diffusePath, maxTexture);
        var index = useTable ? Texture(game, indexPath!, maxTexture) : null;
        if (index is null) useTable = false;
        // characterscroll.shpk lays a second texture over the body's glow: all the colour Kefka's clones have.
        // UNVERIFIED: read as multiplied with the glow, standing still.
        var scroll = mtrl.Shader == "characterscroll.shpk" && Find("_catc.tex") is { } scrollPath ? Texture(game, scrollPath, maxTexture) : null;
        // Their own base texture is one the install holds without its beginning. White in its place would drown the glow.
        var bare = scroll is not null && diffusePath is not null && diffuse is null;
        if (diffuse is null && !useTable) return new(null, false, materialPath, null);
        // These two keep a surface's opacity in the blue of its normal map: feathers are cut out of plain cards by it.
        var opacity = mtrl.Shader is "character.shpk" or "characterlegacy.shpk" && Find("_n.tex", "_norm.tex") is { } normal ? Texture(game, normal, maxTexture) : null;
        var shine = useTable && mtrl.Shader == "characterlegacy.shpk" && Find("_s.tex") is { } shinePath ? Texture(game, shinePath, maxTexture) : null;
        var (w, h) = diffuse is { } d ? (d.W, d.H) : scroll is { } sc ? (sc.W, sc.H) : (index!.Value.W, index!.Value.H);
        var outBgra = new byte[w * h * 4];
        var glowing = new byte[w * h * 4];
        int transparent = 0, cut = 0, lit = 0;
        for (var y = 0; y < h; y++)
        for (var x = 0; x < w; x++)
        {
            var o = (y * w + x) * 4;
            Vector4 c = diffuse is { } dd ? Sample(dd, x * dd.W / w, y * dd.H / h) : bare ? Vector4.Zero : Vector4.One;
            if (useTable)
            {
                var ix = index!.Value;
                var px = Sample(ix, x * ix.W / w, y * ix.H / h);
                // An id map's red picks a pair of rows and its green mixes them, full green being the first.
                var (row, glow, shines) = idPath is not null ? Row(mtrl, px.Z /* red, BGRA order */, 1 - px.Y) : Row(mtrl, px.W, 0);
                if (scroll is { } over) { var o4 = Sample(over, x * over.W / w, y * over.H / h); glow *= new Vector3(o4.X, o4.Y, o4.Z); }
                c = new Vector4(c.X * row.X, c.Y * row.Y, c.Z * row.Z, c.W);
                if (shine is { } sh)
                {
                    var s4 = Sample(sh, x * sh.W / w, y * sh.H / h);
                    // UNVERIFIED: a mask's green is how much shines; red is high on cloth too (King Thordan's cloak).
                    if (mtrl.Masked) s4 = new(s4.Y, s4.Y, s4.Y, 1);
                    var part = 1 - Colourful(c);
                    c = new Vector4(Shone(c.X, s4.X * shines.X * part), Shone(c.Y, s4.Y * shines.Y * part), Shone(c.Z, s4.Z * shines.Z * part), c.W);
                }
                // Light of its own, which the game adds after lighting the surface.
                for (var k = 0; k < 3; k++) glowing[o + k] = (byte)Math.Clamp(glow[k] * 255, 0, 255);
                glowing[o + 3] = 255;
                if (glow.X + glow.Y + glow.Z > 0.05f) lit++;
                if (diffuse is null) c.W = 1;
            }
            if (opacity is { } op && Sample(op, x * op.W / w, y * op.H / h).X is var solid && solid < 0.996f) { c.W = Math.Min(c.W, solid); if (solid < 0.5f) cut++; }
            outBgra[o] = (byte)Math.Clamp(c.X * 255, 0, 255);
            outBgra[o + 1] = (byte)Math.Clamp(c.Y * 255, 0, 255);
            outBgra[o + 2] = (byte)Math.Clamp(c.Z * 255, 0, 255);
            outBgra[o + 3] = (byte)Math.Clamp(c.W * 255, 0, 255);
            if (outBgra[o + 3] < 128) transparent++;
        }
        var cutout = transparent > w * h / 50 || cut > w * h / 1000;
        return new(Png.FromBgra(outBgra, w, h), cutout, materialPath, null, Mask: lit > 0 ? Png.FromBgra(glowing, w, h) : null);
    }

    // Hair, brows and lashes have no colour texture: the hair colour tints them. The normal map's
    // alpha is their opacity and the mask's alpha shades each strand.
    private static Baked BakeHair(GameData game, string materialPath, string? normPath, string? maskPath, int maxTexture)
    {
        var fallback = new Vector4(0.32f, 0.22f, 0.16f, 1f);
        if (normPath is null || Texture(game, normPath, maxTexture) is not { } norm) return new(null, false, materialPath, fallback);
        var mask = maskPath is null ? null : Texture(game, maskPath, maxTexture);
        var (w, h) = (norm.W, norm.H);
        var outBgra = new byte[w * h * 4];
        for (var y = 0; y < h; y++)
        for (var x = 0; x < w; x++)
        {
            var o = (y * w + x) * 4;
            // UNVERIFIED: strand shading between 55% and full brightness.
            var shade = mask is { } m ? 0.55f + 0.45f * Sample(m, x * m.W / w, y * m.H / h).W : 1f;
            var v = (byte)(shade * 255);
            outBgra[o] = outBgra[o + 1] = outBgra[o + 2] = v;
            outBgra[o + 3] = norm.Bgra[o + 3];
        }
        return new(Png.FromBgra(outBgra, w, h), true, materialPath, fallback);
    }

    // BGRA channels as 0..1, in the order they sit in memory (X = blue, Z = red).
    private static Vector4 Sample((byte[] Bgra, int W, int H) t, int x, int y)
    {
        var o = (Math.Min(y, t.H - 1) * t.W + Math.Min(x, t.W - 1)) * 4;
        return new Vector4(t.Bgra[o], t.Bgra[o + 1], t.Bgra[o + 2], t.Bgra[o + 3]) / 255f;
    }

    // UNVERIFIED, by eye against recordings of Dragonsong: what a surface reflects, as if it did so evenly from every side.
    // Gold and silver armour has next to no colour of its own.
    private const float Shine = 0.5f;
    // What has a strong colour of its own keeps it: the dragon's eye under an even grey gloss is deep red in game.
    private static float Colourful(Vector4 c)
    {
        float most = Math.Max(c.X, Math.Max(c.Y, c.Z)), least = Math.Min(c.X, Math.Min(c.Y, c.Z));
        return most <= 0 ? 0 : (most - least) / most * Math.Min(1, most / 0.1f);
    }
    private static float Shone(float own, float shine) => MathF.Sqrt(own * own + Shine * shine * shine);

    // The table's diffuse, glow and specular, BGR to match the texel order. The table stores colour squared.
    private static (Vector3 Diffuse, Vector3 Glow, Vector3 Shine) Row(Mtrl m, float key, float mix)
    {
        var pair = Math.Clamp((int)MathF.Round(key * 15f), 0, 15);
        static Vector3 Bgr(Vector3 v) => new(MathF.Sqrt(MathF.Max(0, v.Z)), MathF.Sqrt(MathF.Max(0, v.Y)), MathF.Sqrt(MathF.Max(0, v.X)));
        Vector3 Pick(Vector3[]? rows) => rows is null ? Vector3.Zero : rows.Length < 32 ? Bgr(rows[pair]) : Bgr(Vector3.Lerp(rows[pair * 2], rows[pair * 2 + 1], mix));
        var shine = Pick(m.Shine);
        return (Pick(m.Table), Pick(m.Glow), shine / MathF.Max(1, MathF.Max(shine.X, MathF.Max(shine.Y, shine.Z))));
    }

    private static readonly Dictionary<string, (byte[] Bgra, int W, int H)?> textures = new();
    // Decoded pictures are 4 MB each and an arena has hundreds, more than a browser's 2 GB: only the last ones stay.
    private const long DecodedLimit = 64_000_000;
    private static readonly Queue<string> decoded = new();
    private static long decodedBytes;

    private static (byte[] Bgra, int W, int H)? Texture(GameData game, string path, int max)
    {
        if (textures.TryGetValue(path, out var t)) return t;
        try
        {
            var file = Locked.File<TexFile>(game, path);
            t = file is null ? null : Png.Downscale(file.ImageData, file.Header.Width, file.Header.Height,
                // A character's oblong picture is two square ones: halving it would blur both.
                path.StartsWith("chara/") && file.Header.Width * file.Header.Height <= 2 * max * max ? Math.Max(file.Header.Width, file.Header.Height) : max);
        }
        catch (Exception e) { Console.Error.WriteLine($"  texture {path}: {e.Message}"); t = null; }
        if (t is { } made)
        {
            decoded.Enqueue(path);
            decodedBytes += made.Bgra.Length;
            while (decodedBytes > DecodedLimit && decoded.Count > 1 && textures.Remove(decoded.Dequeue(), out var old)) decodedBytes -= old!.Value.Bgra.Length;
        }
        return textures[path] = t;
    }

    public sealed record Mtrl(string Shader, string[] Textures, Vector3[]? Table, Vector3[]? Glow = null, Vector3[]? Shine = null, bool Masked = false);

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
        Vector3[]? table = null, glow = null, shine = null;
        int rows = dataSetSize >= 2048 ? 32 : dataSetSize >= 512 ? 16 : 0;
        if (rows > 0)
        {
            var rowBytes = rows == 32 ? 64 : 32;
            table = new Vector3[rows];
            glow = new Vector3[rows];
            shine = new Vector3[rows];
            for (var r = 0; r < rows; r++)
            {
                var at = dataAt + r * rowBytes;
                table[r] = new Vector3((float)BitConverter.ToHalf(d, at), (float)BitConverter.ToHalf(d, at + 2), (float)BitConverter.ToHalf(d, at + 4));
                shine[r] = new Vector3((float)BitConverter.ToHalf(d, at + 8), (float)BitConverter.ToHalf(d, at + 10), (float)BitConverter.ToHalf(d, at + 12));
                // Halves 8-10 of a row: its emissive colour, squared like the diffuse.
                glow[r] = new Vector3((float)BitConverter.ToHalf(d, at + 16), (float)BitConverter.ToHalf(d, at + 18), (float)BitConverter.ToHalf(d, at + 20));
            }
        }
        // Shader key 0xC8BD1DEF: the gloss map holds masks, not colours.
        var keysAt = dataAt + dataSetSize + 12;
        var masked = Enumerable.Range(0, BitConverter.ToUInt16(d, keysAt - 10)).Select(i => keysAt + i * 8).Any(k => BitConverter.ToUInt32(d, k) == 0xC8BD1DEF && BitConverter.ToUInt32(d, k + 4) == 0xA02F4828);
        return new(Str(shaderOffset), textures, table, glow, shine, masked);
    }
}
