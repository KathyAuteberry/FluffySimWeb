using System.Numerics;
using Lumina;
using Lumina.Data.Files;

// One .mdl as a glTF mesh: its LOD 0 meshes in bind pose, each with its base-colour texture.
static class MeshExport
{
    public static int? Build(GameData game, Glb glb, string path, int variant, Dictionary<string, byte[]?> textures, int maxTexture, IReadOnlyDictionary<string, int>? skeletonBones = null, Func<string, Matrix4x4>? deform = null, int[]? bodyRaces = null, Func<Materials.Baked, Vector4?>? tint = null, Func<string[], bool>? shows = null)
    {
        MdlReader model;
        try
        {
            var raw = Locked.File<Lumina.Data.FileResource>(game, path);
            if (raw is null) return null;
            model = new MdlReader(Mdl.Parse(raw.Data));
        }
        catch (Exception e) { Console.Error.WriteLine($"  skip {path}: {e.Message}"); return null; }

        var prims = new List<Glb.Primitive>();
        foreach (var mesh in model.Meshes)
        {
            if (mesh.Positions.Length == 0 || mesh.Indices.Length == 0) continue;
            if (shows is not null && mesh.Parts.Count > 0 && !Keep(mesh, shows)) continue;
            var materialPath = ResolveMaterial(path, mesh.Material, variant);
            // Skin shows the wearer's body, whichever race's model the gear borrowed.
            if (bodyRaces is not null && System.Text.RegularExpressions.Regex.IsMatch(mesh.Material, @"^/mt_c\d{4}b"))
                materialPath = bodyRaces.Select(r => System.Text.RegularExpressions.Regex.Replace(materialPath, @"c\d{4}(?=/obj/body/|b\d{4})", $"c{r:D4}")).FirstOrDefault(game.FileExists) ?? materialPath;
            // Races without their own material for a piece borrow the base race's.
            if (!game.FileExists(materialPath)) materialPath = System.Text.RegularExpressions.Regex.Replace(materialPath, @"mt_c\d{4}", "mt_c0101");
            var baked = Materials.Bake(game, materialPath, maxTexture);
            var factor = tint?.Invoke(baked) ?? baked.Factor ?? (baked.Png is null ? new Vector4(0.55f, 0.58f, 0.65f, 1f) : null);
            var material = glb.Material(baked.Key, baked.Png, baked.Cutout, factor, baked.Shader, baked.Constants, baked.Mask, baked.Second, baked.Normal, baked.OneSided);
            var (joints, weights) = skeletonBones is null ? (null, null) : Skinning(mesh, model.BoneNames, skeletonBones);
            var (positions, normals) = deform is null ? (mesh.Positions, mesh.Normals) : Deform(mesh, model.BoneNames, deform);
            // A light shaft is painted by its vertices; elsewhere their colours steer the shader instead.
            var colors = baked.Shader == "lightshaft.shpk" ? mesh.Colors : null;
            // A layered material: a vertex's opacity says how much of the second layer shows. UNVERIFIED: all of it
            // where the vertices have no colours.
            var blend = baked.Constants?.ContainsKey("layers") == true && mesh.Uvs2 is not null ? mesh.Colors?.Select(c => c.W).ToArray() ?? [.. mesh.Uvs2.Select(_ => 1f)] : null;
            var paint = baked.Constants?.ContainsKey("painted") == true ? mesh.Colors?.SelectMany(c => new[] { c.X, c.Y, c.Z, 1 }).Select(v => (byte)MathF.Round(Math.Clamp(v, 0, 1) * 255)).ToArray() : null;
            prims.Add(new(positions, normals, mesh.Uvs, colors, mesh.Indices, material, joints, weights, blend is null ? null : mesh.Uvs2, blend, paint));
        }
        return prims.Count == 0 ? null : glb.Mesh(Path.GetFileName(path), prims);
    }

    // Only the runs that show, and only their vertices. False when nothing is left.
    private static bool Keep(MdlReader.MeshData mesh, Func<string[], bool> shows)
    {
        if (mesh.Parts.All(p => shows(p.Attributes))) return true;
        uint[] indices = [.. mesh.Parts.Where(p => shows(p.Attributes)).SelectMany(p => mesh.Indices.AsSpan(p.Start, p.Count).ToArray())];
        if (indices.Length == 0) return false;
        int[] kept = [.. indices.Distinct().Order().Select(i => (int)i)];
        var to = kept.Select((v, i) => (v, i)).ToDictionary(x => (uint)x.v, x => (uint)x.i);
        T[] Pick<T>(T[] all) => all.Length == 0 ? all : [.. kept.Select(i => all[i])];
        mesh.Indices = [.. indices.Select(i => to[i])];
        mesh.Positions = Pick(mesh.Positions); mesh.Normals = Pick(mesh.Normals); mesh.Uvs = Pick(mesh.Uvs);
        if (mesh.Uvs2 is not null) mesh.Uvs2 = Pick(mesh.Uvs2);
        if (mesh.Colors is not null) mesh.Colors = Pick(mesh.Colors);
        if (mesh.Joints is not null) mesh.Joints = Pick(mesh.Joints);
        if (mesh.Weights is not null) mesh.Weights = Pick(mesh.Weights);
        return true;
    }

    // Each vertex moved by its bones' deforms, blended by weight.
    private static (Vector3[], Vector3[]) Deform(MdlReader.MeshData mesh, string[] boneNames, Func<string, Matrix4x4> deform)
    {
        if (mesh.Joints is null || mesh.Weights is null) return (mesh.Positions, mesh.Normals);
        var cache = new Dictionary<int, Matrix4x4>();
        var positions = new Vector3[mesh.Positions.Length];
        var normals = new Vector3[mesh.Normals.Length];
        for (var i = 0; i < positions.Length; i++)
        {
            Vector3 p = default, n = default; float total = 0;
            var js = mesh.Joints[i] ?? []; var ws = mesh.Weights[i] ?? [];
            for (var k = 0; k < Math.Min(js.Length, ws.Length); k++)
            {
                if (ws[k] <= 0 || js[k] >= boneNames.Length) continue;
                if (!cache.TryGetValue(js[k], out var m)) cache[js[k]] = m = deform(boneNames[js[k]]);
                p += Vector3.Transform(mesh.Positions[i], m) * ws[k];
                if (i < normals.Length) n += Vector3.TransformNormal(mesh.Normals[i], m) * ws[k];
                total += ws[k];
            }
            positions[i] = total > 0 ? p / total : mesh.Positions[i];
            if (i < normals.Length) normals[i] = total > 0 && n != Vector3.Zero ? Vector3.Normalize(n) : mesh.Normals[i];
        }
        return (positions, normals);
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
        // Body, face, hair and tail materials live with the race and piece they name, which may not be
        // the model's own (skin under gear, hair borrowed from another race).
        var part = System.Text.RegularExpressions.Regex.Match(material, @"^/mt_c(\d{4})([bfht])(\d{4})_");
        if (part.Success)
        {
            var (folder, variant0) = part.Groups[2].Value switch { "b" => ("body", "/v0001"), "f" => ("face", ""), "h" => ("hair", "/v0001"), _ => ("tail", "/v0001") };
            return $"chara/human/c{part.Groups[1].Value}/obj/{folder}/{part.Groups[2].Value}{part.Groups[3].Value}/material{variant0}{material}";
        }
        if (modelPath.StartsWith("chara/equipment/")) return $"{modelPath[..modelPath.IndexOf("/model/", StringComparison.Ordinal)]}/material/v{Math.Max(1, variant):D4}{material}";
        // A few pieces of scenery name a material this way without a folder of their own: they stay plain.
        var end = modelPath.LastIndexOf("/model/", StringComparison.Ordinal);
        if (end < 0) return material;
        var root = modelPath[..end];
        return $"{root}/material/v{Math.Max(1, variant):D4}{material}";
    }
}
