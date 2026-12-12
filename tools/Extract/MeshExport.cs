using System.Numerics;
using Lumina;
using Lumina.Data.Files;

// One .mdl as a glTF mesh: its LOD 0 meshes in bind pose, each with its base-colour texture.
static class MeshExport
{
    public static int? Build(GameData game, Glb glb, string path, int variant, Dictionary<string, byte[]?> textures, int maxTexture, IReadOnlyDictionary<string, int>? skeletonBones = null)
    {
        MdlReader model;
        try
        {
            var raw = game.GetFile(path);
            if (raw is null) return null;
            model = new MdlReader(Mdl.Parse(raw.Data));
        }
        catch (Exception e) { Console.Error.WriteLine($"  skip {path}: {e.Message}"); return null; }

        var prims = new List<Glb.Primitive>();
        foreach (var mesh in model.Meshes)
        {
            if (mesh.Positions.Length == 0 || mesh.Indices.Length == 0) continue;
            var (png, alpha, matKey) = MaterialTexture(game, ResolveMaterial(path, mesh.Material, variant), textures, maxTexture);
            var material = glb.Material(matKey, png, alpha, png is null ? new Vector4(0.55f, 0.58f, 0.65f, 1f) : null);
            var (joints, weights) = skeletonBones is null ? (null, null) : Skinning(mesh, model.BoneNames, skeletonBones);
            prims.Add(new(mesh.Positions, mesh.Normals, mesh.Uvs, null, mesh.Indices, material, joints, weights));
        }
        return prims.Count == 0 ? null : glb.Mesh(Path.GetFileName(path), prims);
    }

    // The four heaviest influences per vertex, re-indexed from the model's bone names to the skeleton.
    private static (ushort[]?, float[]?) Skinning(MdlReader.MeshData mesh, string[] boneNames, IReadOnlyDictionary<string, int> skeleton)
    {
        if (mesh.Joints is null || mesh.Weights is null) return (null, null);
        var n = mesh.Positions.Length;
        var joints = new ushort[n * 4]; var weights = new float[n * 4];
        for (var i = 0; i < n; i++)
        {
            var js = mesh.Joints[i] ?? []; var ws = mesh.Weights[i] ?? [];
            var top = js.Zip(ws).Where(x => x.Second > 0)
                .Select(x => (Bone: x.First < boneNames.Length && skeleton.TryGetValue(boneNames[x.First], out var b) ? b : -1, W: x.Second))
                .Where(x => x.Bone >= 0).OrderByDescending(x => x.W).Take(4).ToArray();
            var sum = top.Sum(x => x.W);
            if (sum <= 0) { weights[i * 4] = 1; continue; }
            for (var k = 0; k < top.Length; k++) { joints[i * 4 + k] = (ushort)top[k].Bone; weights[i * 4 + k] = top[k].W / sum; }
        }
        return (joints, weights);
    }

    // Character materials are named relative to the model's own folder and variant.
    public static string ResolveMaterial(string modelPath, string material, int variant)
    {
        if (!material.StartsWith('/')) return material;
        var root = modelPath[..modelPath.LastIndexOf("/model/", StringComparison.Ordinal)];
        return $"{root}/material/v{Math.Max(1, variant):D4}{material}";
    }

    private static string ReadString(byte[] strings, int offset)
    {
        var end = Array.IndexOf(strings, (byte)0, offset);
        return System.Text.Encoding.UTF8.GetString(strings, offset, (end < 0 ? strings.Length : end) - offset);
    }

    // Cut-out when a real share of the texture is transparent; the shaders alpha-test those.
    private static readonly Dictionary<string, bool> cutout = new();

    private static bool HasCutout(byte[] bgra)
    {
        var transparent = 0;
        for (var i = 3; i < bgra.Length; i += 4) if (bgra[i] < 128) transparent++;
        return transparent > bgra.Length / 4 / 50;
    }

    private static (byte[]? Png, bool Alpha, string Key) MaterialTexture(GameData game, string materialPath, Dictionary<string, byte[]?> cache, int maxTexture)
    {
        string[] texturePaths;
        try
        {
            var file = game.GetFile<MtrlFile>(materialPath);
            if (file is null) return (null, false, materialPath);
            texturePaths = file.TextureOffsets.Select(t => ReadString(file.Strings, t.Offset)).ToArray();
        }
        catch (Exception e) { Console.Error.WriteLine($"  material {materialPath}: {e.Message}"); return (null, false, materialPath); }
        var texPath = texturePaths.FirstOrDefault(t => t.EndsWith("_d.tex") || t.EndsWith("_base.tex"))
                      ?? texturePaths.FirstOrDefault(t => !t.EndsWith("_n.tex") && !t.EndsWith("_norm.tex") && !t.EndsWith("_s.tex") && !t.EndsWith("_m.tex") && !t.EndsWith("_mask.tex") && !t.EndsWith("_id.tex") && !t.Contains("dummy"));
        if (texPath is null) return (null, false, materialPath);
        var tex = new { TexturePath = texPath };
        if (!cache.TryGetValue(tex.TexturePath, out var png))
        {
            try
            {
                var file = game.GetFile<TexFile>(tex.TexturePath);
                if (file is not null)
                {
                    var (bgra, w, h) = Png.Downscale(file.ImageData, file.Header.Width, file.Header.Height, maxTexture);
                    png = Png.FromBgra(bgra, w, h);
                    cutout[tex.TexturePath] = HasCutout(bgra);
                }
            }
            catch (Exception e) { Console.Error.WriteLine($"  texture {tex.TexturePath}: {e.Message}"); }
            cache[tex.TexturePath] = png;
        }
        return (png, cutout.GetValueOrDefault(tex.TexturePath), materialPath + "|" + tex.TexturePath);
    }
}
