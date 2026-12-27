using System.Numerics;
using Lumina;
using Lumina.Data.Files;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// The effects an event object's shared group places, relative to the object, and what each of its states tells
// them (MapStates.Plays), as eobj.json. An
// object without a shared group (an entrance barrier) shows nothing.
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
            result[id.ToString()] = new { effects, plays = MapStates.Plays(game, sg.SgbPath.ExtractText()) };
            Console.WriteLine($"eobj {id}: {sg.SgbPath.ExtractText()}, {effects.Count} effects");
        }
        Directory.CreateDirectory(opts.Out);
        File.WriteAllText(Path.Combine(opts.Out, "eobj.json"), System.Text.Json.JsonSerializer.Serialize(result));
        return [.. paths];
    }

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
            var t = obj.Transform;
            var sub = depth < 4 ? parentSub | (obj.InstanceId & 0xFF) << (8 * (3 - depth)) : parentSub;
            var world = Matrix4x4.CreateScale(t.Scale.X, t.Scale.Y, t.Scale.Z)
                * Matrix4x4.CreateRotationX(t.Rotation.X) * Matrix4x4.CreateRotationY(t.Rotation.Y) * Matrix4x4.CreateRotationZ(t.Rotation.Z)
                * Matrix4x4.CreateTranslation(t.Translation.X, t.Translation.Y, t.Translation.Z) * parent;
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
