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
            var materialPath = ResolveMaterial(path, mesh.Material, variant);
            // Races without their own material for a piece borrow the base race's.
            if (!game.FileExists(materialPath)) materialPath = System.Text.RegularExpressions.Regex.Replace(materialPath, @"mt_c\d{4}", "mt_c0101");
            var baked = Materials.Bake(game, materialPath, maxTexture);
            var material = glb.Material(baked.Key, baked.Png, baked.Cutout, baked.Factor ?? (baked.Png is null ? new Vector4(0.55f, 0.58f, 0.65f, 1f) : null), baked.Shader, baked.Constants, baked.Mask);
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
        // Face and hair bones come from their own skeletons, not exported yet: they ride the head.
        var fallback = skeleton.TryGetValue("j_kao", out var head) ? head : -1;
        var joints = new ushort[n * 4]; var weights = new float[n * 4];
        for (var i = 0; i < n; i++)
        {
            var js = mesh.Joints[i] ?? []; var ws = mesh.Weights[i] ?? [];
            var top = js.Zip(ws).Where(x => x.Second > 0)
                .Select(x => (Bone: x.First < boneNames.Length && skeleton.TryGetValue(boneNames[x.First], out var b) ? b : fallback, W: x.Second))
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
        // Skin under gear and faces live with the race's body and face, not the model.
        var body = System.Text.RegularExpressions.Regex.Match(material, @"^/mt_c(\d{4})b(\d{4})_");
        if (body.Success) return $"chara/human/c{body.Groups[1].Value}/obj/body/b{body.Groups[2].Value}/material/v0001{material}";
        var face = System.Text.RegularExpressions.Regex.Match(material, @"^/mt_c(\d{4})f(\d{4})_");
        if (face.Success) return $"chara/human/c{face.Groups[1].Value}/obj/face/f{face.Groups[2].Value}/material{material}";
        if (modelPath.StartsWith("chara/equipment/")) return $"{modelPath[..modelPath.IndexOf("/model/", StringComparison.Ordinal)]}/material/v{Math.Max(1, variant):D4}{material}";
        var root = modelPath[..modelPath.LastIndexOf("/model/", StringComparison.Ordinal)];
        return $"{root}/material/v{Math.Max(1, variant):D4}{material}";
    }
}
