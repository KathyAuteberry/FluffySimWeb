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

    public sealed record Look(byte Tribe, byte Face, byte Hairstyle, byte TailShape, byte SkinColor = 0, byte EyeColor = 0, byte HairColor = 0);
    public sealed record Preset(byte ClassJob, uint Body, uint Hands, uint Legs, uint Feet, Look Look);

    public static void Run(GameData game, Options opts, IReadOnlyDictionary<uint, Preset> presets)
    {
        var jobs = game.GetExcelSheet<ClassJob>()!;
        var items = game.GetExcelSheet<Item>()!;
        var dir = Path.Combine(opts.Out, "humans");
        Directory.CreateDirectory(dir);
        var manifestPath = Path.Combine(dir, "manifest.json");
        var manifest = File.Exists(manifestPath)
            ? JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(manifestPath)) ?? new()
            : new Dictionary<string, string>();
        foreach (var arg in opts.Positional.SelectMany(a => a.Split(',')))
        {
            var jobId = uint.Parse(arg);
            var job = jobs.GetRow(jobId);
            var abbreviation = job.Abbreviation.ToString();
            const string race = "0801";
            Eid.Add(game, opts.Out, $"c{race}");
            var preset = presets.GetValueOrDefault(jobId);
            var gear = preset is null ? PickGear(items, abbreviation) : PresetGear(items, preset);
            // Keepers of the Moon wear the race's second set of faces.
            var face = preset is null ? 1 : preset.Look.Face + (preset.Look.Tribe % 2 == 0 ? 100 : 0);
            var hair = Existing(game, race, "hair", "h", "hir", preset?.Look.Hairstyle ?? 1);
            var tail = Existing(game, race, "tail", "t", "til", preset?.Look.TailShape ?? 1);
            Console.WriteLine($"job {jobId} {abbreviation} c{race}: {string.Join(", ", gear.Select(g => $"{g.Key} e{g.Value.Model:D4} v{g.Value.Variant}"))}");

            var tint = preset is null ? null : Palette.Tint(game, preset.Look);
            var pbd = new Pbd(game.GetFile("chara/xls/boneDeformer/human.pbd")!.Data);
            var skeleton = Skeleton.FromSklb(game.GetFile($"chara/human/c{race}/skeleton/base/b0001/skl_c{race}b0001.sklb")!.Data);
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
            Part($"chara/human/c{race}/obj/tail/t{tail:D4}/model/c{race}t{tail:D4}_til.mdl", 1);
            foreach (var pap in new[] { "idle", "move_a" })
            {
                var file = game.GetFile($"chara/human/c{race}/animation/a0001/bt_common/resident/{pap}.pap")
                    ?? game.GetFile($"chara/human/c0201/animation/a0001/bt_common/resident/{pap}.pap");
                if (file is null) continue;
                var tf = Pap.Havok(file.Data);
                foreach (var info in Pap.Animations(file.Data))
                {
                    try { glb.Animation(Pap.Sample(tf, info, skeleton), joints, skeleton); Console.WriteLine($"  anim {pap}/{info.Name}"); }
                    catch (Exception e) { Console.Error.WriteLine($"  anim {info.Name}: {e.Message}"); }
                }
            }
            var name = $"job_{jobId}.glb";
            glb.Save(Path.Combine(dir, name));
            manifest[jobId.ToString()] = name;
        }
        File.WriteAllText(manifestPath, JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }));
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
