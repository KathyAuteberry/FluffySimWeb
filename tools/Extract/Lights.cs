using System.Numerics;
using Lumina;
using Lumina.Data.Files;
using Lumina.Data.Parsing.Layer;

// The layout's light objects, with their sub-group nesting: `lights <territory> [x z radius]`.
static class Lights
{
    public static void Run(GameData game, string[] args)
    {
        var row = game.GetExcelSheet<Lumina.Excel.Sheets.TerritoryType>()!.GetRow(uint.Parse(args[0]));
        var bg = row.Bg.ExtractText();
        var bgRoot = "bg/" + bg[..bg.IndexOf("/level/", StringComparison.Ordinal)];
        Vector2? center = args.Length >= 4 ? new(float.Parse(args[1]), float.Parse(args[2])) : null;
        var radius = args.Length >= 4 ? float.Parse(args[3]) : 0;
        foreach (var lgbName in new[] { "bg", "planmap", "planevent", "planlive", "vfx" })
        {
            var lgb = game.GetFile<LgbFile>($"{bgRoot}/level/{lgbName}.lgb");
            if (lgb is null) continue;
            foreach (var layer in lgb.Layers)
            foreach (var obj in layer.InstanceObjects)
                Walk(game, obj, Matrix4x4.Identity, $"{lgbName}:{layer.LayerId}:{layer.Name}", 0, center, radius);
        }
    }

    private static void Walk(GameData game, LayerCommon.InstanceObject obj, Matrix4x4 parent, string path, int depth, Vector2? center, float radius)
    {
        var t = obj.Transform;
        var world = Matrix4x4.CreateScale(t.Scale.X, t.Scale.Y, t.Scale.Z)
                    * Matrix4x4.CreateFromYawPitchRoll(t.Rotation.Y, t.Rotation.X, t.Rotation.Z)
                    * Matrix4x4.CreateTranslation(t.Translation.X, t.Translation.Y, t.Translation.Z) * parent;
        switch (obj.Object)
        {
            case LayerCommon.LightInstanceObject l:
                var p = world.Translation;
                if (center is { } c && Vector2.Distance(new(p.X, p.Z), c) > radius) break;
                var col = l.DiffuseColorHDRI;
                var down = Vector3.TransformNormal(-Vector3.UnitY, world); var fwd = Vector3.TransformNormal(Vector3.UnitZ, world);
                Console.WriteLine($"   rot ({t.Rotation.X:0.##},{t.Rotation.Y:0.##},{t.Rotation.Z:0.##}) -Y→({down.X:0.##},{down.Y:0.##},{down.Z:0.##}) +Z→({fwd.X:0.##},{fwd.Y:0.##},{fwd.Z:0.##})");
                Console.WriteLine($"{path} #{obj.InstanceId} {l.LightType} at ({p.X:0.0},{p.Y:0.0},{p.Z:0.0}) rgb({col.Red},{col.Green},{col.Blue}) x{col.Intensity:0.###} range {l.RangeRate:0.##} atten {l.Attenuation:0.##} cone {l.ConeDegree:0.#} spec {l.SpecularEnabled} bg {l.BGShadowEnabled} dir {l.FollowsDirectionalLight}");
                break;
            case LayerCommon.SharedGroupInstanceObject sg when depth < 6:
                var sgb = game.GetFile<SgbFile>(sg.AssetPath);
                if (sgb is null) break;
                foreach (var lg in sgb.LayerGroups)
                foreach (var l in lg.Layers)
                foreach (var child in l.InstanceObjects)
                    Walk(game, child, world, $"{path} > {System.IO.Path.GetFileNameWithoutExtension(sg.AssetPath)}#{obj.InstanceId}", depth + 1, center, radius);
                break;
        }
    }
}
