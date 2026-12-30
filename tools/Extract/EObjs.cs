using System.Numerics;
using Lumina;
using Lumina.Data.Files;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// The effects an event object's shared group places, relative to the object, and what each of its states tells
// them (MapStates.Plays), as eobj.json. An object without a shared group (an entrance barrier) shows nothing.
// Its models are an item of their own, eobj/<id>.glb: a node each, named by the piece at the top of the group that
// holds it and placed relative to that piece, which the states show, hide and move (MapStates.PiecesOf).
static class EObjs
{
    public static IReadOnlyList<string> Run(GameData game, Options opts, IEnumerable<uint> ids)
    {
        var sheet = game.GetExcelSheet<Lumina.Excel.Sheets.EObj>()!;
        var result = new SortedDictionary<string, object>();
        var paths = new SortedSet<string>();
        foreach (var id in ids)
        {
            if (sheet.GetRowOrDefault(id) is not { } row || row.SgbPath.ValueNullable is not { } sg) continue;
            var effects = new List<object>();
            Collect(game, sg.SgbPath.ExtractText(), Matrix4x4.Identity, effects, paths, 0, 0);
            var path = sg.SgbPath.ExtractText();
            var models = Models(game, path);
            result[id.ToString()] = models.Count == 0 ? new { effects, plays = MapStates.Plays(game, path) }
                : new { effects, plays = MapStates.Plays(game, path), pieces = Places(game, path, models), moves = MapStates.PiecesOf(game, path) };
            Console.WriteLine($"eobj {id}: {sg.SgbPath.ExtractText()}, {effects.Count} effects");
        }
        Directory.CreateDirectory(opts.Out);
        File.WriteAllText(Path.Combine(opts.Out, "eobj.json"), System.Text.Json.JsonSerializer.Serialize(result));
        return [.. paths];
    }

    private sealed record Model(uint Piece, string Path, Matrix4x4 Place);

    public static bool HasModels(GameData game, uint id) => GroupOf(game, id) is { } path && Models(game, path).Count > 0;

    public static void WriteModels(GameData game, Options opts, uint id)
    {
        if (GroupOf(game, id) is not { } path) return;
        var glb = new Glb();
        var meshes = new Dictionary<string, int?>();
        var textures = new Dictionary<string, byte[]?>();
        foreach (var m in Models(game, path))
        {
            if (!meshes.TryGetValue(m.Path, out var mesh)) meshes[m.Path] = mesh = MeshExport.Build(game, glb, m.Path, 0, textures, opts.MaxTexture);
            if (mesh is { } n) glb.Node($"{m.Piece}|{Path.GetFileNameWithoutExtension(m.Path)}", n, m.Place);
        }
        if (meshes.Values.All(m => m is null)) return;
        Directory.CreateDirectory(Path.Combine(opts.Out, "eobj"));
        glb.Save(Path.Combine(opts.Out, "eobj", $"{id}.glb"));
    }

    private static string? GroupOf(GameData game, uint id) => game.GetExcelSheet<Lumina.Excel.Sheets.EObj>()!.GetRowOrDefault(id)?.SgbPath.ValueNullable?.SgbPath.ExtractText();

    private static IEnumerable<InstanceObject> Objects(GameData game, string path)
        => game.GetFile<SgbFile>(path) is { } sgb ? sgb.LayerGroups.SelectMany(g => g.Layers).SelectMany(l => l.InstanceObjects) : [];

    private static List<Model> Models(GameData game, string path)
    {
        var found = new List<Model>();
        foreach (var top in Objects(game, path)) Find(top, top.InstanceId, Matrix4x4.Identity, 0);
        return found;

        void Find(InstanceObject o, uint piece, Matrix4x4 place, int depth)
        {
            if (o.Object is BGInstanceObject bg && bg.AssetPath.EndsWith(".mdl") && !System.Text.RegularExpressions.Regex.IsMatch(bg.AssetPath, @"_(lsf|vfog|vfg)\d*\.mdl$")) found.Add(new(piece, bg.AssetPath, place));
            else if (o.Object is SharedGroupInstanceObject child && depth < 6)
                foreach (var inner in Objects(game, child.AssetPath)) Find(inner, piece, ToMatrix(inner.Transform) * place, depth + 1);
        }
    }

    // Where the file puts the pieces with models: position, rotation in radians (X, then Y, then Z) and scale.
    private static SortedDictionary<string, float[]> Places(GameData game, string path, List<Model> models)
        => new(Objects(game, path).Where(o => models.Any(m => m.Piece == o.InstanceId)).ToDictionary(o => o.InstanceId.ToString(), o => o.Transform is var t
            ? new[] { t.Translation.X, t.Translation.Y, t.Translation.Z, t.Rotation.X, t.Rotation.Y, t.Rotation.Z, t.Scale.X, t.Scale.Y, t.Scale.Z } : []));

    private static Matrix4x4 ToMatrix(Lumina.Data.Parsing.Common.Transformation t)
        => Matrix4x4.CreateScale(t.Scale.X, t.Scale.Y, t.Scale.Z)
           * Matrix4x4.CreateRotationX(t.Rotation.X) * Matrix4x4.CreateRotationY(t.Rotation.Y) * Matrix4x4.CreateRotationZ(t.Rotation.Z)
           * Matrix4x4.CreateTranslation(t.Translation.X, t.Translation.Y, t.Translation.Z);

    // The effects these objects show.
    public static SortedSet<string> Effects(GameData game, IEnumerable<uint> ids)
    {
        var paths = new SortedSet<string>();
        foreach (var id in ids)
            if (game.GetExcelSheet<Lumina.Excel.Sheets.EObj>()!.GetRowOrDefault(id)?.SgbPath.ValueNullable is { } sg) Collect(game, sg.SgbPath.ExtractText(), Matrix4x4.Identity, [], paths, 0, 0);
        return paths;
    }

    private static void Collect(GameData game, string path, Matrix4x4 parent, List<object> effects, SortedSet<string> paths, int depth, uint parentSub)
    {
        if (depth > 5 || game.GetFile<SgbFile>(path) is not { } sgb) return;
        foreach (var group in sgb.LayerGroups)
        foreach (var layer in group.Layers)
        foreach (var obj in layer.InstanceObjects)
        {
            var sub = depth < 4 ? parentSub | (obj.InstanceId & 0xFF) << (8 * (3 - depth)) : parentSub;
            var world = ToMatrix(obj.Transform) * parent;
            switch (obj.Object)
            {
                case VFXInstanceObject vfx when vfx.AssetPath.EndsWith(".avfx"):
                    Matrix4x4.Decompose(world, out var scale, out var rotation, out var position);
                    effects.Add(new
                    {
                        sub, path = vfx.AssetPath, position = new[] { position.X, position.Y, position.Z },
                        rotation = new[] { rotation.X, rotation.Y, rotation.Z, rotation.W }, scale = new[] { scale.X, scale.Y, scale.Z },
                    });
                    paths.Add(vfx.AssetPath);
                    break;
                case SharedGroupInstanceObject child:
                    Collect(game, child.AssetPath, world, effects, paths, depth + 1, sub);
                    break;
            }
        }
    }
}
