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
        foreach (var arg in opts.Positional.SelectMany(a => a.Split(',')))
        {
            var id = uint.Parse(arg);
            // One monster that can't be read leaves the rest of the fight its own.
            try { One(id); } catch (Exception e) { Console.WriteLine($"bnpc {id}: failed: {e}"); }
        }
        return effects;

        void One(uint id)
        {
            if (Look(game, id) is not { } found) { Console.WriteLine($"bnpc {id}: no row"); return; }
            var (mc, scale) = found;
            var skl = mc.Type is 2 or 3 ? Prefix(mc.Type, mc.Model) : null;
            // The generic helper body: retail never draws it, the encounter's VFX stand in.
            if (mc.Type == 3 && mc.Model == 9994) { Save(id, new(null, scale, mc.Type, true, Skeleton: skl)); Console.WriteLine($"bnpc {id}: invisible helper"); return; }
            if (skl is not null) Eid.Add(game, skl);
            if (mc.Type == 1 && bases.GetRowOrDefault(id) is { } person && Human.Npc(game, opts, person, out var acted) is { } figure)
            {
                figure.Save(Path.Combine(dir, $"{id}.glb"));
                Save(id, new($"{id}.glb", scale, mc.Type, Casts: acted.Count > 0 ? acted : null));
                Console.WriteLine($"bnpc {id}: a person, scale {scale} → {id}.glb");
                return;
            }
            var pieces = Pieces(mc, id < Form ? bases.GetRowOrDefault(id)?.NpcEquip.ValueNullable : null);
            if (pieces.Count == 0) { Console.WriteLine($"bnpc {id}: ModelChara {mc.RowId} type {mc.Type} not supported"); Save(id, new(null, scale, mc.Type, Skeleton: skl)); return; }
            // A demihuman carries the effect of its body piece.
            var main = pieces.Find(p => p.Slot == 1) is { Path: not null } top ? top : pieces[0];
            var folder = Folder(main.Path);
            var look = Imc.Read(game, folder, main.Variant, main.Slot);
            var worn = look is { } l0 ? Imc.Effect(game, folder, l0.Vfx, mc.Type == 3 ? 'm' : 'e') : null;
            if (worn is not null) effects.Add(worn);
            if (mc.Type == 3 && look is { Material: 0 }) { Save(id, new(null, scale, mc.Type, worn is null, Skeleton: skl, Vfx: worn, Rest: worn is null ? null : Eid.Rest(game, skl!, LoadSkeleton(game, mc.Type, mc.Model, mc.Base)))); Console.WriteLine($"bnpc {id}: no surface, effect {worn}"); return; }
            var glb = new Glb();
            var textures = new Dictionary<string, byte[]?>();
            var meshes = 0;
            var skeleton = LoadSkeleton(game, mc.Type, mc.Model, mc.Base);
            var bones = skeleton?.Names.Select((n, i) => (n, i)).GroupBy(x => x.n).ToDictionary(g => g.Key, g => g.First().i);
            var skin = skeleton is null ? ((int, int[])?)null : glb.Skeleton(skeleton);
            foreach (var (path, variant, slot) in pieces)
            {
                var row = Imc.Read(game, Folder(path), variant, slot);
                bool Worn(string[] attributes) => attributes.All(a => Imc.Shows(row?.Attributes ?? 0x3FF, a));
                int? Build(Func<string[], bool> shows) => MeshExport.Build(game, glb, path, row?.Material ?? variant, textures, opts.MaxTexture, bones, shows: shows);
                if (Build(a => Worn(a) && !a.Any(Imc.Switched.Contains)) is { } mesh) { glb.Node(Path.GetFileNameWithoutExtension(path), mesh, Matrix4x4.Identity, skin?.Item1); meshes++; }
                for (var n = 0; n < Imc.Switched.Length; n++)
                    if (Build(a => Worn(a) && a.Contains(Imc.Switched[n])) is { } part) glb.Node($"part{n + 1}", part, Matrix4x4.Identity, skin?.Item1);
            }
            string? stance = null;
            if (mc.Type is 2 or 3 && skin is { } held && id < Form && bases.GetRowOrDefault(id)?.NpcEquip.ValueNullable is { RowId: not 0 } hands)
                stance = Weapons.Equip(game, glb, skl!, hands, held.Item2, bones!, textures, opts.MaxTexture);
            var casts = new Dictionary<string, string>();
            var castFx = new Dictionary<string, List<Tmb.CastFx>>();
            if (skeleton is not null && skin is { } sk) 
            {
                var resident = AddAnimations(game, glb, mc.Type, mc.Model, skeleton, sk.Item2, castFx, stance);
                AddActionAnimations(game, glb, mc.Type, mc.Model, skeleton, sk.Item2, resident, opts.ActionsOf?.GetValueOrDefault(id) ?? [.. opts.Actions], opts.TimelinesOf?.GetValueOrDefault(id) ?? [], casts, stance);
            }
            if (meshes == 0) { Console.WriteLine($"bnpc {id}: no model at {main.Path}"); Save(id, new(null, scale, mc.Type, Skeleton: skl)); return; }
            var file = $"{id}.glb";
            glb.Save(Path.Combine(dir, file));
            Save(id, new(file, scale, mc.Type, Casts: casts.Count > 0 ? casts : null, Skeleton: skl, CastFx: castFx.Count > 0 ? castFx : null, Vfx: worn, Lights: mc.Type == 3 ? Lights(game, mc.Model) : null));
            foreach (var fx in castFx.Values.SelectMany(l => l)) effects.Add(fx.Path);
            Console.WriteLine($"bnpc {id}: {main.Path} v{main.Variant} scale {scale} → {file}");
        }
    }

    private static void Save(uint id, Entry entry) => Items.Line("bnpc/manifest.json", id.ToString(), entry);

    // What a status turns its holder into is kept as a battle NPC of its own: this plus its Transformation row.
    // The page's models.ts counts the same way.
    public const uint Form = 10_000_000;

    // UNVERIFIED: a transformation's scale takes the place of the NPC's own.
    private static (Lumina.Excel.Sheets.ModelChara Model, float Scale)? Look(GameData game, uint id)
    {
        if (id > Form)
            return game.GetExcelSheet<Lumina.Excel.Sheets.Transformation>()!.GetRowOrDefault(id - Form) is { } form && form.Model.ValueNullable is { RowId: not 0 } shape ? (shape, form.Scale) : null;
        return game.GetExcelSheet<Lumina.Excel.Sheets.BNpcBase>()!.GetRowOrDefault(id) is { } npc && npc.ModelChara.ValueNullable is { } model ? (model, npc.Scale) : null;
    }

    // The skeleton id a [SKL_ID] timeline key resolves with.
    public static string? SkeletonOf(GameData game, uint id) => Look(game, id) is { Model: { Type: 2 or 3 } mc } ? Prefix(mc.Type, mc.Model) : null;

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

    // Every animation of the resident battle set (idle, deaths, generic casts), the special idles a model
    // state picks, and the effects each cast loop's timelines start: those of "_sp_<x>_1", the motion that
    // leads into the loop, end as their timeline says; those of "_sp_<x>_2lp" begin after it and last the cast.
    // Returns the names of the clips it stored.
    private static HashSet<string> AddAnimations(GameData game, Glb glb, byte type, ushort model, Skeleton skeleton, int[] joints, Dictionary<string, List<Tmb.CastFx>> castFx, string? stance)
    {
        var dir = $"chara/{Kind(type)}/{Prefix(type, model)}/animation/a0001/{stance ?? "bt_common"}";
        var names = new HashSet<string>();
        // A demihuman's set is spread over the files a person's is, some of them empty.
        void Residents() { foreach (var name in new[] { Kind(type), "idle", "move_a" }) Add($"{dir}/resident/{name}.pap"); }
        Residents();
        if (stance is not null) { dir = $"chara/{Kind(type)}/{Prefix(type, model)}/animation/a0001/bt_common"; Residents(); }
        var stands = names.Any(n => n.EndsWith("_id0"));
        for (var n = 1; n <= 5; n++)
        {
            Add($"{dir}/idle_sp/idle_sp_{n}.pap");
            Add($"{dir}/idle_sp/idle_sp_{n}_high.pap");
        }
        // UNVERIFIED: one without an idle of its own stands in its first special one.
        if (!stands && names.FirstOrDefault(n => n.EndsWith("_idle_sp1")) is { } special) glb.SameAnimation(special, special + "_id0");
        if (names.Count == 0) Console.WriteLine($"  no animations in {dir}");
        return names;

        void Add(string path)
        {
            if (game.GetFile(path) is not { Data.Length: > 32 } file) return;
            Tagfile tf;
            try { tf = Pap.Havok(file.Data); }
            catch (Exception e) when (e is InvalidDataException or ArgumentException) { Console.WriteLine($"  no animations: {path}, {file.Data.Length} bytes: {e.Message}"); return; }
            var infos = Pap.Animations(file.Data);
            var timelines = Tmb.FromPap(file.Data);
            for (var i = 0; i < infos.Count && i < timelines.Count; i++)
                if (System.Text.RegularExpressions.Regex.Match(infos[i].Name, @"_sp_([a-z0-9]+)_(1|2lp)$") is { Success: true } m)
                {
                    var loops = m.Groups[2].Value != "1";
                    var lead = loops && infos.FirstOrDefault(a => a.Name == infos[i].Name[..^3] + "1") is { } first ? Pap.Frames(tf, first) : 0;
                    foreach (var fx in timelines[i].Where(f => f.Path.EndsWith(".avfx")))
                        (castFx.TryGetValue(m.Groups[1].Value, out var l) ? l : castFx[m.Groups[1].Value] = []).Add(new(lead + fx.Time, loops ? null : fx.Time + fx.Duration, fx.Path));
                }
            foreach (var info in infos)
            {
                if (!names.Add(info.Name)) continue;
                try
                {
                    glb.Animation(Pap.Sample(tf, info, skeleton), joints, skeleton);
                    Console.WriteLine($"  anim {info.Name}");
                }
                catch (Exception e) { names.Remove(info.Name); Console.Error.WriteLine($"  anim {info.Name}: {e.Message}"); }
            }
        }
    }

    // Per action: its release animation (Action.AnimationEnd) as clip "act_<id>", and what its cast bar plays
    // (Action.AnimationStart → "battle/mon_sp_<x>_start", the resident "<…>_sp_<x>_1" then "_sp_<x>_2lp"):
    // the loop's letter, or "=<id>" for a file of its own, clip "cast_<id>". Per timeline a scenario plays by
    // number, clip "tl_<id>".
    private static void AddActionAnimations(GameData game, Glb glb, byte type, ushort model, Skeleton skeleton, int[] joints, HashSet<string> resident,
        IEnumerable<uint> actions, IEnumerable<uint> timelines, Dictionary<string, string> casts, string? stance)
    {
        var skl = Prefix(type, model);
        var stored = new Dictionary<string, string?>();
        var sheet = game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!;
        foreach (var id in actions)
        {
            if (sheet.GetRowOrDefault(id) is not { } action) continue;
            var start = action.AnimationStart.ValueNullable?.Name.ValueNullable?.Key.ToString() ?? "";
            if (System.Text.RegularExpressions.Regex.Match(start, @"/mon_sp_([a-z0-9]+)_start$") is { Success: true } m) casts[id.ToString()] = (start.Contains("/show/") ? "show_" : start.Contains("/hide/") ? "hide_" : "") + m.Groups[1].Value;
            // UNVERIFIED: a player's spell on a monster plays the one magic cast its set has, whatever the school.
            else if (start.StartsWith("battle/magic_") && resident.Any(n => n.EndsWith("_mgc_thm_2lp"))) casts[id.ToString()] = "magic";
            else if (Clip(start, $"cast_{id}")) casts[id.ToString()] = $"={id}";
            else if (start != "") Console.WriteLine($"  cast {id}: nothing for {start}");
            Clip(action.AnimationEnd.ValueNullable?.Key.ToString() ?? "", $"act_{id}");
        }
        var rows = game.GetExcelSheet<Lumina.Excel.Sheets.ActionTimeline>()!;
        foreach (var id in timelines) Clip(rows.GetRowOrDefault(id)?.Key.ToString() ?? "", $"tl_{id}");

        // A timeline's animation is in a file of its own name, or in the resident set.
        bool Clip(string key, string name)
        {
            if (key == "") return false;
            key = key.Replace("[SKL_ID]", skl);
            if (!stored.TryGetValue(key, out var twin))
            {
                twin = null;
                if (new[] { stance, "bt_common" }.Where(s => s is not null).Select(s => game.GetFile($"chara/{Kind(type)}/{skl}/animation/a0001/{s}/{key}.pap")).FirstOrDefault(f => f is { Data.Length: > 32 }) is { Data.Length: > 32 } file)
                    try
                    {
                        var sampled = Pap.Sample(Pap.Havok(file.Data), Pap.Animations(file.Data).First(), skeleton);
                        sampled.Name = twin = name;
                        glb.Animation(sampled, joints, skeleton);
                        Console.WriteLine($"  {name}: {key}");
                    }
                    catch (Exception e) { twin = null; Console.Error.WriteLine($"  {name} {key}: {e.Message}"); }
                else if (game.GetFile($"chara/action/{key}.tmb") is { } tmb && Tmb.Clip(tmb.Data) is { } own && resident.Contains(own)) { twin = own; glb.SameAnimation(own, name); }
                stored[key] = twin;
                return twin is not null;
            }
            if (twin is null) return false;
            glb.SameAnimation(twin, name);
            return true;
        }
    }

    public sealed record Entry(string? File, float Scale, byte Type, bool Invisible = false, Dictionary<string, string>? Casts = null, string? Skeleton = null, Dictionary<string, List<Tmb.CastFx>>? CastFx = null, string? Vfx = null, Dictionary<string, List<float[][]>>? Lights = null, Dictionary<int, float[]>? Rest = null);

    // How bright each of a monster's materials glows (R, G, B by frame), by what plays it: "<slot>_default" or
    // "<slot>_sp<state>". The havok bones are the materials, the first one numbered 1.
    // UNVERIFIED: in the order of their letters, which fits the one model whose parts can be told apart.
    private static Dictionary<string, List<float[][]>>? Lights(GameData game, ushort model)
    {
        if (game.GetFile($"chara/monster/m{model:D4}/animation/s0001/body/material.pap") is not { } file) return null;
        const int most = 32;
        var stand = new Skeleton { Names = new string[most], Parents = new int[most], Translations = new Vector3[most], Rotations = new Quaternion[most], Scales = new Vector3[most] };
        var lights = new Dictionary<string, List<float[][]>>();
        try
        {
            var tf = Pap.Havok(file.Data);
            foreach (var info in Pap.Animations(file.Data).Where(i => i.Name.StartsWith("csxm_")))
            {
                var tracks = Pap.Sample(tf, info, stand).Tracks;
                List<float[][]> materials = [];
                for (var bone = 1; tracks.TryGetValue(bone, out var track); bone++)
                {
                    float[][] frames = [.. track.Item1.Select(v => new[] { MathF.Round(v.X, 3), MathF.Round(v.Y, 3), MathF.Round(v.Z, 3) })];
                    materials.Add(frames.All(f => f.SequenceEqual(frames[0])) ? [frames[0]] : frames);
                }
                lights[info.Name["csxm_".Length..]] = materials;
            }
        }
        catch (Exception e) { Console.Error.WriteLine($"  materials of m{model:D4}: {e.Message}"); }
        return lights.Count > 0 ? lights : null;
    }

    private static string Folder(string path) => path[..path.IndexOf("/model/", StringComparison.Ordinal)];

    // The models an NPC is put together from, each with its variant and its place in the variant file. A
    // demihuman wears what its gear row names, or the whole of one set.
    private static List<(string Path, int Variant, int Slot)> Pieces(Lumina.Excel.Sheets.ModelChara mc, Lumina.Excel.Sheets.NpcEquip? gear)
    {
        if (mc.Type == 3) return [($"chara/monster/m{mc.Model:D4}/obj/body/b{mc.Base:D4}/model/m{mc.Model:D4}b{mc.Base:D4}.mdl", mc.Variant, 0)];
        if (mc.Type != 2) return [];
        uint[] worn = gear is { RowId: not 0 } g ? [g.ModelHead, g.ModelBody, g.ModelHands, g.ModelLegs, g.ModelFeet] : [];
        if (worn.All(id => id == 0)) worn = [.. Enumerable.Repeat(mc.Base | (uint)mc.Variant << 16, 5)];
        return [.. worn.Select((id, slot) => (Id: id, Slot: slot)).Where(w => w.Id != 0).Select(w =>
            ($"chara/demihuman/d{mc.Model:D4}/obj/equipment/e{w.Id & 0xFFFF:D4}/model/d{mc.Model:D4}e{w.Id & 0xFFFF:D4}_{Slots[w.Slot]}.mdl", (int)(w.Id >> 16 & 0xFF), w.Slot))];
    }

    private static readonly string[] Slots = ["met", "top", "glv", "dwn", "sho"];
}
