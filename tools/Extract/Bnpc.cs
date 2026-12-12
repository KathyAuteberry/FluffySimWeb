using System.Numerics;
using System.Text.Json;
using Lumina;

// Battle NPC models: BNpcBase → ModelChara → the monster body or demihuman equipment models, as
// bind-pose glTF. Humans (ModelChara type 1) need race bodies and NpcEquip and are not built yet.
static class Bnpc
{
    public static void Run(GameData game, Options opts)
    {
        var bases = game.GetExcelSheet<Lumina.Excel.Sheets.BNpcBase>()!;
        var charas = game.GetExcelSheet<Lumina.Excel.Sheets.ModelChara>()!;
        var dir = Path.Combine(opts.Out, "bnpc");
        Directory.CreateDirectory(dir);
        var manifestPath = Path.Combine(dir, "manifest.json");
        var manifest = File.Exists(manifestPath)
            ? JsonSerializer.Deserialize<Dictionary<string, Entry>>(File.ReadAllText(manifestPath)) ?? new()
            : new Dictionary<string, Entry>();
        foreach (var arg in opts.Positional.SelectMany(a => a.Split(',')))
        {
            var id = uint.Parse(arg);
            if (bases.GetRowOrDefault(id) is not { } bnpc) { Console.WriteLine($"bnpc {id}: no row"); continue; }
            var mc = bnpc.ModelChara.Value;
            // The generic helper body: retail never draws it, the encounter's VFX stand in.
            if (mc.Type == 3 && mc.Model == 9994) { manifest[id.ToString()] = new(null, bnpc.Scale, mc.Type, true); Console.WriteLine($"bnpc {id}: invisible helper"); continue; }
            var paths = ModelPaths(mc.Type, mc.Model, mc.Base);
            if (paths.Count == 0) { Console.WriteLine($"bnpc {id}: ModelChara {bnpc.ModelChara.RowId} type {mc.Type} not supported"); manifest[id.ToString()] = new(null, bnpc.Scale, mc.Type); continue; }
            var glb = new Glb();
            var textures = new Dictionary<string, byte[]?>();
            var meshes = 0;
            foreach (var path in paths)
                if (MeshExport.Build(game, glb, path, mc.Variant, textures, opts.MaxTexture) is { } mesh) { glb.Node(Path.GetFileNameWithoutExtension(path), mesh, Matrix4x4.Identity); meshes++; }
            if (meshes == 0) { Console.WriteLine($"bnpc {id}: no model at {paths[0]}"); manifest[id.ToString()] = new(null, bnpc.Scale, mc.Type); continue; }
            var file = $"{id}.glb";
            File.WriteAllBytes(Path.Combine(dir, file), glb.Build());
            manifest[id.ToString()] = new(file, bnpc.Scale, mc.Type);
            Console.WriteLine($"bnpc {id}: {paths[0]} v{mc.Variant} scale {bnpc.Scale} → {file}");
        }
        File.WriteAllText(manifestPath, JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }));
    }

    public sealed record Entry(string? File, float Scale, byte Type, bool Invisible = false);

    private static List<string> ModelPaths(byte type, ushort model, byte @base) => type switch
    {
        3 => new List<string> { $"chara/monster/m{model:D4}/obj/body/b{@base:D4}/model/m{model:D4}b{@base:D4}.mdl" },
        2 => new[] { "met", "top", "glv", "dwn", "sho" }.Select(slot => $"chara/demihuman/d{model:D4}/obj/equipment/e{@base:D4}/model/d{model:D4}e{@base:D4}_{slot}.mdl").ToList(),
        _ => new List<string>(),
    };
}
