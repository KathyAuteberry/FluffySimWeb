using System.Numerics;
using Lumina;
using Lumina.Data.Files;
using Lumina.Data.Parsing.Layer;
using Lumina.Models.Models;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// A territory's static scenery (terrain plates plus the bg layout's models and shared groups)
// near the arena, as one .glb.
static class Arena
{
    private sealed record Placed(string Mdl, Matrix4x4 World, string Layer);

    public static void Run(GameData game, Options opts)
    {
        var territory = uint.Parse(opts.Positional[0]);
        var row = game.GetExcelSheet<Lumina.Excel.Sheets.TerritoryType>()!.GetRow(territory);
        var bg = row.Bg.ExtractText();
        var bgRoot = "bg/" + bg[..bg.IndexOf("/level/", StringComparison.Ordinal)];
        Console.WriteLine($"territory {territory}: {bgRoot}");
        var placed = new List<Placed>();

        if (game.GetFile<TeraFile>($"{bgRoot}/bgplate/terrain.tera") is { } tera)
        {
            for (var i = 0; i < tera.PlateCount; i++)
            {
                var p = tera.GetPlatePosition(i);
                placed.Add(new($"{bgRoot}/bgplate/{i:D4}.mdl", Matrix4x4.CreateTranslation(p.X, 0, p.Y), "terrain"));
            }
        }

        foreach (var lgbName in new[] { "bg", "planmap", "planevent", "planlive" })
        {
            var lgb = game.GetFile<LgbFile>($"{bgRoot}/level/{lgbName}.lgb");
            if (lgb is null) continue;
            foreach (var layer in lgb.Layers)
            {
                var key = $"{lgbName}:{layer.LayerId}:{layer.Name}";
                var before = placed.Count;
                foreach (var obj in layer.InstanceObjects) Collect(game, obj, Matrix4x4.Identity, key, placed, 0);
                if (opts.List && placed.Count > before)
                    Console.WriteLine($"  layer {key} festival={layer.FestivalID}: {placed.Count - before} models");
            }
        }

        var center = opts.Center ?? Vector2.Zero;
        var selected = placed.Where(p =>
        {
            if (opts.Layers is { } only && p.Layer != "terrain" && !only.Any(l => p.Layer.Contains(l))) return false;
            if (opts.SkipLayers.Any(l => p.Layer.Contains(l))) return false;
            if (opts.Center is null) return true;
            var pos = new Vector2(p.World.M41, p.World.M43);
            return p.Layer == "terrain" || Vector2.Distance(pos, center) <= opts.Radius;
        }).ToList();
        Console.WriteLine($"{placed.Count} model placements, {selected.Count} selected");
        if (opts.List) return;

        var glb = new Glb();
        var meshCache = new Dictionary<string, int?>();
        var textureCache = new Dictionary<string, byte[]?>();
        var n = 0;
        foreach (var p in selected)
        {
            if (!meshCache.TryGetValue(p.Mdl, out var mesh))
                meshCache[p.Mdl] = mesh = BuildMesh(game, glb, p.Mdl, textureCache, opts.MaxTexture);
            if (mesh is { } m) { glb.Node($"{p.Layer}|{Path.GetFileNameWithoutExtension(p.Mdl)}", m, p.World); n++; }
        }
        var dir = Path.Combine(opts.Out, "territory", territory.ToString());
        Directory.CreateDirectory(dir);
        var bytes = glb.Build();
        File.WriteAllBytes(Path.Combine(dir, "arena.glb"), bytes);
        Console.WriteLine($"arena: {n} nodes, {meshCache.Count(c => c.Value != null)} meshes, {bytes.Length / 1024 / 1024} MiB → {dir}/arena.glb");
    }

    private static void Collect(GameData game, InstanceObject obj, Matrix4x4 parent, string layer, List<Placed> placed, int depth)
    {
        var world = ToMatrix(obj.Transform) * parent;
        switch (obj.Object)
        {
            case BGInstanceObject bgObj when bgObj.AssetPath.EndsWith(".mdl"):
                placed.Add(new(bgObj.AssetPath, world, layer));
                break;
            case SharedGroupInstanceObject sg when depth < 6:
                var sgb = game.GetFile<SgbFile>(sg.AssetPath);
                if (sgb is null) break;
                foreach (var group in sgb.LayerGroups)
                foreach (var l in group.Layers)
                foreach (var child in l.InstanceObjects)
                    Collect(game, child, world, layer, placed, depth + 1);
                break;
        }
    }

    // Layout rotations are Euler radians applied X, then Y, then Z.
    private static Matrix4x4 ToMatrix(Lumina.Data.Parsing.Common.Transformation t)
        => Matrix4x4.CreateScale(t.Scale.X, t.Scale.Y, t.Scale.Z)
           * Matrix4x4.CreateRotationX(t.Rotation.X) * Matrix4x4.CreateRotationY(t.Rotation.Y) * Matrix4x4.CreateRotationZ(t.Rotation.Z)
           * Matrix4x4.CreateTranslation(t.Translation.X, t.Translation.Y, t.Translation.Z);

    private static int? BuildMesh(GameData game, Glb glb, string path, Dictionary<string, byte[]?> textures, int maxTexture)
    {
        Model model;
        try
        {
            var mdl = game.GetFile<MdlFile>(path);
            if (mdl is null) return null;
            model = new Model(mdl, Model.ModelLod.High);
        }
        catch (Exception e) { Console.Error.WriteLine($"  skip {path}: {e.Message}"); return null; }

        var prims = new List<Glb.Primitive>();
        foreach (var mesh in model.Meshes)
        {
            if (mesh.Vertices.Length == 0 || mesh.Indices.Length == 0) continue;
            if (!mesh.Types.Contains(Mesh.MeshType.Main)) continue;
            var v = mesh.Vertices;
            var positions = v.Select(x => x.Position is { } p ? new Vector3(p.X, p.Y, p.Z) : Vector3.Zero).ToArray();
            var normals = v.Select(x => x.Normal is { } nn && nn.LengthSquared() > 0 ? Vector3.Normalize(nn) : Vector3.UnitY).ToArray();
            var uvs = v.Select(x => x.UV is { } uv ? new Vector2(uv.X, uv.Y) : Vector2.Zero).ToArray();
            var indices = mesh.Indices.Select(i => (uint)i).ToArray();
            var (png, alpha, matKey) = MaterialTexture(game, mesh, textures, maxTexture);
            var material = glb.Material(matKey, png, alpha, png is null ? new Vector4(0.55f, 0.58f, 0.65f, 1f) : null);
            prims.Add(new(positions, normals, uvs, null, indices, material));
        }
        return prims.Count == 0 ? null : glb.Mesh(Path.GetFileName(path), prims);
    }

    // Cut-out when a real share of the texture is transparent; the bg shaders alpha-test those.
    private static readonly Dictionary<string, bool> cutout = new();

    private static bool HasCutout(byte[] bgra)
    {
        var transparent = 0;
        for (var i = 3; i < bgra.Length; i += 4) if (bgra[i] < 128) transparent++;
        return transparent > bgra.Length / 4 / 50;
    }

    private static (byte[]? Png, bool Alpha, string Key) MaterialTexture(GameData game, Mesh mesh, Dictionary<string, byte[]?> cache, int maxTexture)
    {
        var mat = mesh.Material;
        try { mat.Update(game); } catch { return (null, false, mat?.MaterialPath ?? "none"); }
        var key = mat.ResolvedPath ?? mat.MaterialPath ?? "none";
        var tex = mat.Textures?.FirstOrDefault(t => t.TexturePath.EndsWith("_d.tex"))
                  ?? mat.Textures?.FirstOrDefault(t => t.TextureUsageRaw.ToString().Contains("ColorMap0") || t.TextureUsageRaw.ToString().Contains("Diffuse"));
        if (tex is null) return (null, false, key);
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
        var alpha = cutout.GetValueOrDefault(tex.TexturePath);
        return (png, alpha, key + "|" + tex.TexturePath);
    }
}
