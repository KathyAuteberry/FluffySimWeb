using System.Numerics;
using System.Text.Json;
using Lumina;

// Battle NPC models: BNpcBase → ModelChara → the monster body or demihuman equipment models, as
// bind-pose glTF. Humans (ModelChara type 1) are built by Human.
static class Bnpc
{
    // Returns the effect files the models' cast animations start.
    public static IEnumerable<string> Run(GameData game, Options opts)
    {
        var effects = new SortedSet<string>();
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
            // One monster that can't be read leaves the rest of the fight its own.
            try { One(id); } catch (Exception e) { Console.WriteLine($"bnpc {id}: failed: {e}"); }
        }
        File.WriteAllText(manifestPath, JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }));
        return effects;

        void One(uint id)
        {
            if (bases.GetRowOrDefault(id) is not { } bnpc) { Console.WriteLine($"bnpc {id}: no row"); return; }
            var mc = bnpc.ModelChara.Value;
            var skl = mc.Type is 2 or 3 ? Prefix(mc.Type, mc.Model) : null;
            // The generic helper body: retail never draws it, the encounter's VFX stand in.
            if (mc.Type == 3 && mc.Model == 9994) { manifest[id.ToString()] = new(null, bnpc.Scale, mc.Type, true, Skeleton: skl); Console.WriteLine($"bnpc {id}: invisible helper"); return; }
            if (skl is not null) Eid.Add(game, opts.Out, skl);
            if (mc.Type == 1 && Human.Npc(game, opts, bnpc) is { } figure)
            {
                figure.Save(Path.Combine(dir, $"{id}.glb"));
                manifest[id.ToString()] = new($"{id}.glb", bnpc.Scale, mc.Type);
                Console.WriteLine($"bnpc {id}: a person, scale {bnpc.Scale} → {id}.glb");
                return;
            }
            var paths = ModelPaths(mc.Type, mc.Model, mc.Base);
            if (paths.Count == 0) { Console.WriteLine($"bnpc {id}: ModelChara {bnpc.ModelChara.RowId} type {mc.Type} not supported"); manifest[id.ToString()] = new(null, bnpc.Scale, mc.Type, Skeleton: skl); return; }
            // UNVERIFIED for demihumans: the body piece's variant stands for the whole.
            var folder = paths[0][..paths[0].IndexOf("/model/", StringComparison.Ordinal)];
            var look = Imc.Read(game, folder, mc.Variant, mc.Type == 2 ? 1 : 0);
            var worn = look is { } l0 ? Imc.Effect(game, folder, l0.Vfx, mc.Type == 3 ? 'm' : 'e') : null;
            if (worn is not null) effects.Add(worn);
            if (mc.Type == 3 && look is { Material: 0 }) { manifest[id.ToString()] = new(null, bnpc.Scale, mc.Type, worn is null, Skeleton: skl, Vfx: worn); Console.WriteLine($"bnpc {id}: no surface, effect {worn}"); return; }
            var glb = new Glb();
            var textures = new Dictionary<string, byte[]?>();
            var meshes = 0;
            var skeleton = LoadSkeleton(game, mc.Type, mc.Model, mc.Base);
            var bones = skeleton?.Names.Select((n, i) => (n, i)).GroupBy(x => x.n).ToDictionary(g => g.Key, g => g.First().i);
            var skin = skeleton is null ? ((int, int[])?)null : glb.Skeleton(skeleton);
            foreach (var path in paths)
                if (MeshExport.Build(game, glb, path, look?.Material ?? mc.Variant, textures, opts.MaxTexture, bones) is { } mesh) { glb.Node(Path.GetFileNameWithoutExtension(path), mesh, Matrix4x4.Identity, skin?.Item1); meshes++; }
            var casts = new Dictionary<string, string>();
            var castFx = new Dictionary<string, List<Tmb.Fx>>();
            if (skeleton is not null && skin is { } sk) { AddAnimations(game, glb, mc.Type, mc.Model, skeleton, sk.Item2, castFx); AddActionAnimations(game, glb, mc.Type, mc.Model, skeleton, sk.Item2, opts.Actions, casts); }
            if (meshes == 0) { Console.WriteLine($"bnpc {id}: no model at {paths[0]}"); manifest[id.ToString()] = new(null, bnpc.Scale, mc.Type, Skeleton: skl); return; }
            var file = $"{id}.glb";
            glb.Save(Path.Combine(dir, file));
            manifest[id.ToString()] = new(file, bnpc.Scale, mc.Type, Casts: casts.Count > 0 ? casts : null, Skeleton: skl, CastFx: castFx.Count > 0 ? castFx : null, Vfx: worn);
            foreach (var fx in castFx.Values.SelectMany(l => l)) effects.Add(fx.Path);
            Console.WriteLine($"bnpc {id}: {paths[0]} v{mc.Variant} scale {bnpc.Scale} → {file}");
        }
    }

    // The skeleton id a [SKL_ID] timeline key resolves with.
    public static string? SkeletonOf(GameData game, uint bnpcBase)
        => game.GetExcelSheet<Lumina.Excel.Sheets.BNpcBase>()!.GetRowOrDefault(bnpcBase)?.ModelChara.ValueNullable is { Type: 2 or 3 } mc ? Prefix(mc.Type, mc.Model) : null;

    private static string Kind(byte type) => type == 3 ? "monster" : "demihuman";
    private static string Prefix(byte type, ushort model) => $"{(type == 3 ? 'm' : 'd')}{model:D4}";

    private static Skeleton? LoadSkeleton(GameData game, byte type, ushort model, byte @base)
    {
        var path = $"chara/{Kind(type)}/{Prefix(type, model)}/skeleton/base/b0001/skl_{Prefix(type, model)}b0001.sklb";
        var file = game.GetFile(path);
        if (file is null) { Console.WriteLine($"  no skeleton at {path}"); return null; }
        try { return Skeleton.FromSklb(file.Data); }
        catch (Exception e) { Console.Error.WriteLine($"  skeleton {path}: {e.Message}"); return null; }
    }

    // Every animation of the resident battle set (idle, deaths, generic casts), and the effects
    // each cast loop's timelines start ("_sp_<x>_1" and "_sp_<x>_2lp" → castFx[x]).
    private static void AddAnimations(GameData game, Glb glb, byte type, ushort model, Skeleton skeleton, int[] joints, Dictionary<string, List<Tmb.Fx>> castFx)
    {
        var dir = $"chara/{Kind(type)}/{Prefix(type, model)}/animation/a0001/bt_common/resident";
        var path = $"{dir}/{Kind(type)}.pap";
        var file = game.GetFile(path) ?? game.GetFile(path = $"{dir}/idle.pap");
        if (file is null) { Console.WriteLine($"  no animations at {path}"); return; }
        Tagfile tf;
        try { tf = Pap.Havok(file.Data); }
        catch (Exception e) when (e is InvalidDataException or ArgumentException) { Console.WriteLine($"  no animations: {path}, {file.Data.Length} bytes: {e.Message}"); return; }
        var infos = Pap.Animations(file.Data);
        var timelines = Tmb.FromPap(file.Data);
        for (var i = 0; i < infos.Count && i < timelines.Count; i++)
            if (System.Text.RegularExpressions.Regex.Match(infos[i].Name, @"_sp_([a-z0-9]+)_(1|2lp)$") is { Success: true } m)
                foreach (var fx in timelines[i].Where(f => f.Path.EndsWith(".avfx")))
                    (castFx.TryGetValue(m.Groups[1].Value, out var l) ? l : castFx[m.Groups[1].Value] = []).Add(fx);
        foreach (var info in infos)
        {
            try { glb.Animation(Pap.Sample(tf, info, skeleton), joints, skeleton); Console.WriteLine($"  anim {info.Name}"); }
            catch (Exception e) { Console.Error.WriteLine($"  anim {info.Name}: {e.Message}"); }
        }
    }

    // Per action: its release animation (Action.AnimationEnd, a mon_sp file of this skeleton) as
    // clip "act_<id>", and which resident cast loop its cast bar plays (Action.AnimationStart →
    // "battle/mon_sp_<x>_start", the resident "<…>_sp_<x>_1" then "_sp_<x>_2lp").
    private static void AddActionAnimations(GameData game, Glb glb, byte type, ushort model, Skeleton skeleton, int[] joints, List<uint> actions, Dictionary<string, string> casts)
    {
        var sheet = game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!;
        foreach (var id in actions)
        {
            if (sheet.GetRowOrDefault(id) is not { } action) continue;
            var start = action.AnimationStart.ValueNullable?.Name.ValueNullable?.Key.ToString() ?? "";
            if (System.Text.RegularExpressions.Regex.Match(start, @"^battle/mon_sp_([a-z0-9]+)_start$") is { Success: true } m) casts[id.ToString()] = m.Groups[1].Value;
            var key = action.AnimationEnd.ValueNullable?.Key.ToString() ?? "";
            if (!key.Contains("[SKL_ID]")) continue;
            var path = $"chara/{Kind(type)}/{Prefix(type, model)}/animation/a0001/bt_common/{key.Replace("[SKL_ID]", Prefix(type, model))}.pap";
            if (game.GetFile(path) is not { } file) continue;
            try
            {
                var tf = Pap.Havok(file.Data);
                var info = Pap.Animations(file.Data).First();
                var sampled = Pap.Sample(tf, info, skeleton);
                sampled.Name = $"act_{id}";
                glb.Animation(sampled, joints, skeleton);
                Console.WriteLine($"  action {id} {action.Name}: {key}");
            }
            catch (Exception e) { Console.Error.WriteLine($"  action {id} {path}: {e.Message}"); }
        }
    }

    public sealed record Entry(string? File, float Scale, byte Type, bool Invisible = false, Dictionary<string, string>? Casts = null, string? Skeleton = null, Dictionary<string, List<Tmb.Fx>>? CastFx = null, string? Vfx = null);

    private static List<string> ModelPaths(byte type, ushort model, byte @base) => type switch
    {
        3 => new List<string> { $"chara/monster/m{model:D4}/obj/body/b{@base:D4}/model/m{model:D4}b{@base:D4}.mdl" },
        2 => new[] { "met", "top", "glv", "dwn", "sho" }.Select(slot => $"chara/demihuman/d{model:D4}/obj/equipment/e{@base:D4}/model/d{model:D4}e{@base:D4}_{slot}.mdl").ToList(),
        _ => new List<string>(),
    };
}
