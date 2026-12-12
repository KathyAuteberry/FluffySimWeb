using System.Numerics;
using System.Text.Json;
using Lumina;
using Lumina.Excel.Sheets;

// Stand-in party members: a female Miqo'te (c0801) in the job's own highest-level gear from the Item sheet,
// skinned to the race skeleton with its idle and run animations. Retail party members look like
// the players behind them; the page swaps these out once real appearances reach it.
static class Human
{
    private static readonly string[] Slots = ["met", "top", "glv", "dwn", "sho"];

    public static void Run(GameData game, Options opts)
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
            var gear = PickGear(items, abbreviation);
            Console.WriteLine($"job {jobId} {abbreviation} c{race}: {string.Join(", ", gear.Select(g => $"{g.Key} e{g.Value.Model:D4} v{g.Value.Variant}"))}");

            var skeleton = Skeleton.FromSklb(game.GetFile($"chara/human/c{race}/skeleton/base/b0001/skl_c{race}b0001.sklb")!.Data);
            foreach (var (kind, prefix, set) in new[] { ("face", "f", 1), ("hair", "h", 1), ("met", "m", gear.GetValueOrDefault("met").Model), ("top", "t", gear.GetValueOrDefault("top").Model) })
                if (ExtraSkeleton(game, race, kind, prefix, set) is { } extra) skeleton.Merge(extra);
            var bones = skeleton.Names.Select((n, i) => (n, i)).GroupBy(x => x.n).ToDictionary(g => g.Key, g => g.First().i);
            var glb = new Glb();
            var (skin, joints) = glb.Skeleton(skeleton);
            var textures = new Dictionary<string, byte[]?>();
            void Part(string path, int variant)
            {
                if (MeshExport.Build(game, glb, path, variant, textures, opts.MaxTexture, bones) is { } mesh) glb.Node(Path.GetFileNameWithoutExtension(path), mesh, Matrix4x4.Identity, skin);
                else Console.WriteLine($"  missing {path}");
            }
            foreach (var slot in Slots)
            {
                if (!gear.TryGetValue(slot, out var g)) continue;
                // Most gear has no Miqo'te model: retail draws the Midlander female one, deformed to the
                // race's skeleton (human.pbd). The deform isn't applied here. UNVERIFIED how far that shows.
                var path = new[] { race, "0201", "0101" }.Select(r => $"chara/equipment/e{g.Model:D4}/model/c{r}e{g.Model:D4}_{slot}.mdl").FirstOrDefault(game.FileExists);
                if (path is not null) Part(path, g.Variant);
            }
            Part($"chara/human/c{race}/obj/face/f0001/model/c{race}f0001_fac.mdl", 1);
            Part($"chara/human/c{race}/obj/hair/h0001/model/c{race}h0001_hir.mdl", 1);
            Part($"chara/human/c{race}/obj/tail/t0001/model/c{race}t0001_til.mdl", 1);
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
            File.WriteAllBytes(Path.Combine(dir, name), glb.Build());
            manifest[jobId.ToString()] = name;
        }
        File.WriteAllText(manifestPath, JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }));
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
