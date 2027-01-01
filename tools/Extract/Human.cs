using System.Numerics;
using System.Text.Json;
using Lumina;
using Lumina.Excel.Sheets;

// Party members: a female Miqo'te (c0801) with the plugin's look and gear for the job, or, for a
// job it has no preset for, the job's highest-level gear from the Item sheet; skinned to the race
// skeleton with its idle and run animations. Gear made only for another race is deformed to fit,
// as the game does. Skin, hair and eyes take the colours the character creator shows.
static class Human
{
    private static readonly string[] Slots = ["met", "top", "glv", "dwn", "sho"];

    // The actions behind the page's buttons; an attack's are its weapon's.
    public static readonly uint[] Buttons = [.. FluffySim.Web.Host.HotbarActions.AllIds.Where(id => id is not (FluffySim.Web.Host.HotbarActions.Attack or FluffySim.Web.Host.HotbarActions.Shot))];

    public sealed record Look(byte Tribe, byte Face, byte Hairstyle, byte TailShape, byte SkinColor = 0, byte EyeColor = 0, byte HairColor = 0, byte Gender = 1);
    public sealed record Preset(byte ClassJob, uint Body, uint Hands, uint Legs, uint Feet, Look Look);

    public static void Run(GameData game, Options opts, IReadOnlyDictionary<uint, Preset> presets)
    {
        var jobs = game.GetExcelSheet<ClassJob>()!;
        var items = game.GetExcelSheet<Item>()!;
        var dir = Path.Combine(opts.Out, "humans");
        Directory.CreateDirectory(dir);
        foreach (var arg in opts.Positional.SelectMany(a => a.Split(',')))
        {
            var jobId = uint.Parse(arg);
            var job = jobs.GetRow(jobId);
            var abbreviation = job.Abbreviation.ToString();
            const string race = "0801";
            Eid.Add(game, $"c{race}");
            var preset = presets.GetValueOrDefault(jobId);
            var gear = preset is null ? PickGear(items, abbreviation) : PresetGear(items, preset);
            // Keepers of the Moon wear the race's second set of faces.
            var face = preset is null ? 1 : preset.Look.Face + (preset.Look.Tribe % 2 == 0 ? 100 : 0);
            var hair = Existing(game, race, "hair", "h", "hir", preset?.Look.Hairstyle ?? 1);
            var tail = Existing(game, race, "tail", "t", "til", preset?.Look.TailShape ?? 1);
            Console.WriteLine($"job {jobId} {abbreviation} c{race}: {string.Join(", ", gear.Select(g => $"{g.Key} e{g.Value.Model:D4} v{g.Value.Variant}"))}");

            var tint = preset is null ? null : Palette.Tint(game, preset.Look);
            var glb = Build(game, opts, race, gear, face, hair, tail, tint, (glb, joints, bones, textures) => Weapons.Attach(game, glb, items, abbreviation, preset is not null, race, joints, bones, textures, opts.MaxTexture), pushed: true, Own(game, abbreviation, opts.Actions));
            var name = $"job_{jobId}.glb";
            glb.Save(Path.Combine(dir, name));
            Items.Line("humans/manifest.json", jobId.ToString(), name);
        }
    }

    // A figure's body, gear and hair on its race's skeleton, with the clips it stands and runs in.
    private static Glb Build(GameData game, Options opts, string race, Dictionary<string, (int Model, int Variant)> gear, int face, int hair, int? tail,
        Func<Materials.Baked, Vector4?>? tint, Func<Glb, int[], Dictionary<string, int>, Dictionary<string, byte[]?>, string?>? arm, bool pushed, IEnumerable<Lumina.Excel.Sheets.Action>? actions = null, Dictionary<string, string>? casts = null)
    {
        var pbd = new Pbd(game.GetFile("chara/xls/boneDeformer/human.pbd")!.Data);
        var skeleton = Skeleton.FromSklb((game.GetFile($"chara/human/c{race}/skeleton/base/b0001/skl_c{race}b0001.sklb") ?? throw new FileNotFoundException($"no skeleton for c{race}")).Data);
        foreach (var (kind, prefix, set) in new[] { ("face", "f", face), ("hair", "h", hair), ("met", "m", gear.GetValueOrDefault("met").Model), ("top", "t", gear.GetValueOrDefault("top").Model) })
            if (ExtraSkeleton(game, race, kind, prefix, set) is { } extra) skeleton.Merge(extra);
        var bones = skeleton.Names.Select((n, i) => (n, i)).GroupBy(x => x.n).ToDictionary(g => g.Key, g => g.First().i);
        var glb = new Glb();
        var (skin, joints) = glb.Skeleton(skeleton);
        var textures = new Dictionary<string, byte[]?>();
        void Part(string path, int variant, int from = 0)
        {
            Func<string, Matrix4x4>? deform = null;
            if (from != 0 && pbd.Path(from, int.Parse(race)) is { } chain)
                deform = bone => chain.Aggregate(Matrix4x4.Identity, (m, d) => m * Pbd.For(d, bone, skeleton, bones));
            if (MeshExport.Build(game, glb, path, variant, textures, opts.MaxTexture, bones, deform, [.. Ancestors(pbd, int.Parse(race))], tint) is { } mesh) glb.Node(Path.GetFileNameWithoutExtension(path), mesh, Matrix4x4.Identity, skin);
            else Console.WriteLine($"  missing {path}");
        }
        foreach (var slot in Slots)
        {
            if (!gear.TryGetValue(slot, out var g)) continue;
            // Gear without a model for the race borrows the nearest ancestor race's, deformed to fit.
            var from = Ancestors(pbd, int.Parse(race)).FirstOrDefault(r => game.FileExists(GearPath(r, g.Model, slot)));
            if (from == 0) { Console.WriteLine($"  no {slot} e{g.Model:D4}"); continue; }
            if (from != int.Parse(race)) Console.WriteLine($"  {slot} from c{from:D4}");
            Part(GearPath(from, g.Model, slot), g.Variant, from);
        }
        Part($"chara/human/c{race}/obj/face/f{face:D4}/model/c{race}f{face:D4}_fac.mdl", 1);
        Part($"chara/human/c{race}/obj/hair/h{hair:D4}/model/c{race}h{hair:D4}_hir.mdl", 1);
        if (tail is not null) Part($"chara/human/c{race}/obj/tail/t{tail:D4}/model/c{race}t{tail:D4}_til.mdl", 1);
        var armed = arm?.Invoke(glb, joints, bones, textures);
        // A stance's own idle and run come first, so the page finds them before the unarmed ones.
        if (armed is { } stance)
            foreach (var pap in new[] { "idle", "move_a" }) Borrowed(game.GetFile($"chara/human/c0101/animation/a0001/{stance}/resident/{pap}.pap"), n => n.EndsWith("_id0") || n.EndsWith("_02f_lp0"));
        foreach (var pap in new[] { "idle", "move_a" })
        {
            var file = game.GetFile($"chara/human/c{race}/animation/a0001/bt_common/resident/{pap}.pap")
                ?? game.GetFile($"chara/human/{(int.Parse(race) / 100 % 2 == 0 ? "c0201" : "c0101")}/animation/a0001/bt_common/resident/{pap}.pap");
            if (file is null) continue;
            var tf = Pap.Havok(file.Data);
            foreach (var info in Pap.Animations(file.Data))
            {
                if (armed is not null && (info.Name.EndsWith("_id0") || info.Name.EndsWith("_02f_lp0"))) continue;
                try { glb.Animation(Pap.Sample(tf, info, skeleton), joints, skeleton); Console.WriteLine($"  anim {pap}/{info.Name}"); }
                catch (Exception e) { Console.Error.WriteLine($"  anim {info.Name}: {e.Message}"); }
            }
        }
        const string common = "chara/human/c0101/animation/a0001/bt_common";
        if (pushed) Borrowed(game.GetFile($"{common}/resident/action.pap"), n => n.Contains("_pc_knockback_"));
        // ModelState 28's pose: hanging in the air, as Floating Fetters holds a player. A woman has one of her own.
        var of = int.Parse(race) / 100 % 2 == 0 ? "c0201" : "c0101";
        Borrowed(game.GetFile($"chara/human/{of}/animation/a0001/bt_common/idle_sp/idle_sp_2.pap"), _ => true, from: of);
        // An NPC's other pose (ModelState 27), as Haurchefant's behind his shield, belongs to its own race.
        if (casts is not null) Own("idle_sp/idle_sp_1", null);
        // The file with a person's deaths, whose name nobody has worked out: only its hash is known.
        Borrowed(ByHash(game, $"{common}/resident", 0xDEEAB310), n => n.EndsWith("_ded"));
        foreach (var action in actions ?? [])
        {
            // UNVERIFIED: a weapon's own version of an action, where it has one, before the common one.
            var key = action.AnimationEnd.ValueNullable?.Key.ToString() ?? "";
            var own = armed is null ? null : game.GetFile($"chara/human/c0101/animation/a0001/{armed}/{key}.pap");
            if (casts is not null)
            {
                var start = action.AnimationStart.ValueNullable?.Name.ValueNullable?.Key.ToString() ?? "";
                if (Own(start, $"cast_{action.RowId}")) casts[action.RowId.ToString()] = $"={action.RowId}";
                // A school of magic's lead-in and loop, "cbbm_mgc_<school>_1" and "…_2lp".
                else if (start.StartsWith("battle/magic_") && game.GetFile($"chara/action/{start}.tmb") is { } begins
                    && System.Text.RegularExpressions.Regex.Match(Tmb.Clip(begins.Data) ?? "", "_(mgc_[a-z0-9]+)_1$") is { Success: true } school)
                {
                    var spell = school.Groups[1].Value;
                    if (!casts.ContainsValue(spell)) Borrowed(game.GetFile($"{common}/resident/action.pap"), n => n.EndsWith($"_{spell}_1") || n.EndsWith($"_{spell}_2lp"));
                    casts[action.RowId.ToString()] = spell;
                }
                if (Own(key, $"act_{action.RowId}")) continue;
            }
            if ((own ?? game.GetFile($"{common}/{key}.pap")) is { } file) Borrowed(file, _ => true, $"act_{action.RowId}");
            else if (game.GetFile($"chara/action/{key}.tmb") is { } tmb && Tmb.Clip(tmb.Data) is { } clip) Borrowed(game.GetFile($"{common}/resident/action.pap"), n => n == clip, $"act_{action.RowId}");
        }

        // An animation made for this body itself.
        bool Own(string key, string? name)
        {
            key = key.Replace("[SKL_ID]", $"c{race}");
            if (key == "" || (game.GetFile($"chara/human/c{race}/animation/a0001/bt_common/{key}.pap") ?? (WithWeapon.TryGetValue(key, out var folder) ? ByHash(game, folder, key) : null)) is not { Data.Length: > 32 } file) return false;
            Borrowed(file, _ => true, name, $"c{race}");
            return true;
        }

        // Only the Hyuran man, or one other race, has these. Another body keeps its own bone lengths and takes the turns;
        // what moves (the hips, a grip) moves in proportion to the leg. UNVERIFIED against the game.
        void Borrowed(Lumina.Data.FileResource? file, Func<string, bool> wanted, string? name = null, string from = "c0101")
            => Borrow(game, glb, skeleton, joints, file, wanted, name, from);
        return glb;
    }

    private static void Borrow(GameData game, Glb glb, Skeleton skeleton, int[] joints, Lumina.Data.FileResource? file, Func<string, bool> wanted, string? name = null, string from = "c0101")
    {
        if (file is null) { Console.WriteLine("  an animation to borrow is missing"); return; }
        var lender = Skeleton.FromSklb(game.GetFile($"chara/human/{from}/skeleton/base/b0001/skl_{from}b0001.sklb")!.Data);
        var hips = Array.IndexOf(lender.Names, "n_hara");
        var bones = skeleton.Names.Select((n, i) => (n, i)).GroupBy(x => x.n).ToDictionary(g => g.Key, g => g.First().i);
        var size = hips >= 0 && bones.TryGetValue("n_hara", out var own) ? skeleton.Translations[own].Length() / lender.Translations[hips].Length() : 1;
        var tf = Pap.Havok(file.Data);
        foreach (var info in Pap.Animations(file.Data).Where(i => wanted(i.Name)).Take(name is null ? int.MaxValue : 1))
            try
            {
                var lent = Pap.Sample(tf, info, lender);
                var to = new SampledAnimation { Name = name ?? lent.Name, Frames = lent.Frames, FrameDuration = lent.FrameDuration };
                foreach (var (bone, (t, r, sc)) in lent.Tracks)
                    if (bones.TryGetValue(lender.Names[bone], out var mine))
                        to.Tracks[mine] = ([.. t.Select(v => skeleton.Translations[mine] + (v - lender.Translations[bone]) * size)], r, sc);
                glb.Animation(to, joints, skeleton);
                Console.WriteLine($"  anim {info.Name}{(name is null ? "" : $" as {name}")}, borrowed at {size:F2}");
            }
            catch (Exception e) { Console.Error.WriteLine($"  anim {info.Name}: {e.Message}"); }
    }

    // A limit break's motions on their own, for any job's body: they are the same for all who share it.
    public static void Limit(GameData game, Options opts, uint id)
    {
        const string race = "0801", common = "chara/human/c0101/animation/a0001/bt_common";
        var skeleton = Skeleton.FromSklb(game.GetFile($"chara/human/c{race}/skeleton/base/b0001/skl_c{race}b0001.sklb")!.Data);
        var glb = new Glb();
        var (_, joints) = glb.Skeleton(skeleton);
        var (start, loop, end) = LimitBreaks.Keys(game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!.GetRow(id));
        foreach (var (key, name) in new[] { (start, $"cast_{id}"), (loop, $"castlp_{id}"), (end, $"act_{id}") })
            if (key != "") Borrow(game, glb, skeleton, joints, game.GetFile($"{common}/{key}.pap"), _ => true, name);
        var dir = Path.Combine(opts.Out, "humans");
        Directory.CreateDirectory(dir);
        var file = $"limit_{id}.glb";
        glb.Save(Path.Combine(dir, file));
        var (jobs, bars) = LimitBreaks.Users(game, id);
        Items.Line("humans/limits.json", id.ToString(), new { file, jobs, bars });
    }

    // The players' actions among these that a job has.
    private static IEnumerable<Lumina.Excel.Sheets.Action> Own(GameData game, string job, IEnumerable<uint> actions)
    {
        var has = typeof(ClassJobCategory).GetProperty(job);
        var sheet = game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!;
        return actions.Select(sheet.GetRowOrDefault).OfType<Lumina.Excel.Sheets.Action>()
            .Where(a => a.ClassJobCategory.ValueNullable is { RowId: not 0 } c && has?.GetValue(c) is true && a.AnimationEnd.RowId != 0 && !LimitBreaks.Is(a));
    }

    // Haurchefant's, Estinien's and Ysayle's own actions lie with their weapon's animations, in folders known by hash only.
    private static readonly Dictionary<string, uint> WithWeapon = new()
    {
        ["human_sp/c0501/human_sp130"] = 0xE04927C7, ["human_sp/c0501/human_sp131"] = 0x07548150,
        ["mon_sp/c0501/hide/mon_sp007"] = 0xA5C79175, ["mon_sp/c0601/hide/mon_sp002"] = 0xAF7E9E02,
    };

    private static Lumina.Data.FileResource? ByHash(GameData game, uint folder, string key) =>
        ByHash(game, (ulong)folder << 32 | (uint)GameData.ParseFilePath($"chara/{key}.pap").IndexHash);

    private static Lumina.Data.FileResource? ByHash(GameData game, string folder, uint file) =>
        ByHash(game, (ulong)GameData.ParseFilePath(folder + "/x").FolderHash << 32 | file);

    private static Lumina.Data.FileResource? ByHash(GameData game, ulong hash)
    {
        foreach (var category in game.Repositories.Values.SelectMany(r => r.Categories.Values).SelectMany(c => c))
            if (category.IndexHashTableEntries?.TryGetValue(hash, out var entry) == true) return category.GetFile<Lumina.Data.FileResource>(entry.DataFileId, entry.Offset);
        return null;
    }

    // A human among the battle NPCs, from the look and gear the sheets give it. Null when they give none:
    // a copy of a player takes theirs from its spawn packet.
    public static Glb? Npc(GameData game, Options opts, BNpcBase npc, out Dictionary<string, string> casts)
    {
        casts = [];
        if (npc.BNpcCustomize.ValueNullable is not { } c || npc.NpcEquip.ValueNullable is not { RowId: not 0 } worn || c.Race.RowId == 0) return null;
        // Bodies are numbered by race, the Highlander having one apart from the other Hyur.
        var body = c.Tribe.RowId switch { 1 => 1, 2 => 3, _ => (int)c.Race.RowId switch { 2 => 5, 3 => 11, 4 => 7, 5 => 9, var r => 13 + (r - 6) * 2 } } + c.Gender;
        // Children (body type 4) have bodies of their own.
        var race = $"{body:D2}{Math.Max((byte)1, c.BodyType):D2}";
        var gear = new Dictionary<string, (int Model, int Variant)>();
        foreach (var (slot, id) in new[] { ("met", worn.ModelHead), ("top", worn.ModelBody), ("glv", worn.ModelHands), ("dwn", worn.ModelLegs), ("sho", worn.ModelFeet) })
            if (id != 0 || slot != "met") gear[slot] = ((int)(id & 0xFFFF), (int)Math.Max(1, (id >> 16) & 0xFF));
        // UNVERIFIED: only the cat's and the dragon's tail; a lion's or a rabbit's ears are left out.
        int? tail = c.Race.RowId is 4 or 6 ? Existing(game, race, "tail", "t", "til", c.ExtraFeature1) : null;
        var acted = casts;
        var sheet = game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!;
        var actions = (opts.ActionsOf?.GetValueOrDefault(npc.RowId) ?? [.. opts.Actions]).Select(sheet.GetRowOrDefault).OfType<Lumina.Excel.Sheets.Action>();
        Console.WriteLine($"  c{race} face {c.Face} hair {c.HairStyle}: {string.Join(", ", gear.Select(g => $"{g.Key} e{g.Value.Model:D4} v{g.Value.Variant}"))}");
        Eid.Add(game, $"c{race}");
        var tint = Palette.Tint(game, new((byte)c.Tribe.RowId, c.Face, c.HairStyle, 0, c.SkinColor, c.EyeColor, c.HairColor, (byte)c.Gender));
        return Build(game, opts, race, gear, Existing(game, race, "face", "f", "fac", c.Face), Existing(game, race, "hair", "h", "hir", c.HairStyle), tail, tint,
            (glb, joints, bones, textures) => Weapons.Equip(game, glb, $"c{race}", worn, joints, bones, textures, opts.MaxTexture), pushed: false, actions, casts: acted);
    }

    private static string GearPath(int race, int model, string slot) => $"chara/equipment/e{model:D4}/model/c{race:D4}e{model:D4}_{slot}.mdl";

    private static IEnumerable<int> Ancestors(Pbd pbd, int race)
    {
        for (var r = race; r != 0; r = pbd.Parent(r)) yield return r;
    }

    // chara/xls/charadb/*.est: which partial skeleton a race's face, hair or gear piece uses.
    private static Skeleton? ExtraSkeleton(GameData game, string race, string kind, string prefix, int set)
    {
        var est = kind switch { "face" => "faceskeletontemplate", "hair" => "hairskeletontemplate", _ => $"extra_{kind}" };
        var d = game.GetFile($"chara/xls/charadb/{est}.est")?.Data;
        if (d is null || set == 0) return null;
        var count = BitConverter.ToInt32(d, 0);
        var raceCode = ushort.Parse(race);
        for (var i = 0; i < count; i++)
        {
            if (BitConverter.ToUInt16(d, 4 + i * 4) != set || BitConverter.ToUInt16(d, 6 + i * 4) != raceCode) continue;
            var id = BitConverter.ToUInt16(d, 4 + count * 4 + i * 2);
            var path = $"chara/human/c{race}/skeleton/{kind}/{prefix}{id:D4}/skl_c{race}{prefix}{id:D4}.sklb";
            var file = game.GetFile(path);
            if (file is null) { Console.WriteLine($"  no {path}"); return null; }
            Console.WriteLine($"  + {path}");
            return Skeleton.FromSklb(file.Data);
        }
        return null;
    }

    // A customize value names a model set, as long as the race has one; else the first set.
    private static int Existing(GameData game, string race, string kind, string prefix, string suffix, int set)
    {
        if (game.FileExists($"chara/human/c{race}/obj/{kind}/{prefix}{set:D4}/model/c{race}{prefix}{set:D4}_{suffix}.mdl")) return set;
        Console.WriteLine($"  no {kind} {set}, using 1");
        return 1;
    }

    // Bareheaded, so hair and ears show.
    private static Dictionary<string, (int Model, int Variant)> PresetGear(Lumina.Excel.ExcelSheet<Item> items, Preset preset)
    {
        var picked = new Dictionary<string, (int, int)>();
        foreach (var (slot, id) in new[] { ("top", preset.Body), ("glv", preset.Hands), ("dwn", preset.Legs), ("sho", preset.Feet) })
            if (items.GetRowOrDefault(id) is { ModelMain: not 0 } item)
                picked[slot] = ((int)(item.ModelMain & 0xFFFF), (int)((item.ModelMain >> 16) & 0xFF));
        return picked;
    }

    private static Dictionary<string, (int Model, int Variant)> PickGear(Lumina.Excel.ExcelSheet<Item> items, string job)
    {
        var picked = new Dictionary<string, (int, int)>();
        var candidates = items.Where(i => i.ModelMain != 0 && i.ClassJobCategory.ValueNullable?.Name.ToString() == job)
            .OrderByDescending(i => i.LevelEquip).ThenByDescending(i => i.LevelItem.RowId).ToList();
        foreach (var item in candidates)
        {
            var slot = item.EquipSlotCategory.ValueNullable;
            if (slot is not { } s) continue;
            string? key = s.Head == 1 ? "met" : s.Body == 1 ? "top" : s.Gloves == 1 ? "glv" : s.Legs == 1 ? "dwn" : s.Feet == 1 ? "sho" : null;
            if (key is null || picked.ContainsKey(key)) continue;
            picked[key] = ((int)(item.ModelMain & 0xFFFF), (int)((item.ModelMain >> 16) & 0xFF));
        }
        return picked;
    }
}
