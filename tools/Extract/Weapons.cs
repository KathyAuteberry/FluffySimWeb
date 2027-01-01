using System.Numerics;
using System.Text;
using Lumina;
using Lumina.Excel.Sheets;

// The weapon a job holds, drawn, on the bone and at the size its attach table names. The plugin's own
// stand-ins carry none; the page shows them armed because every player in a fight is.
static class Weapons
{
    // Stance folder, then the attach-table names of the main hand's and the off hand's weapon.
    private static readonly Dictionary<string, (string Stance, string Main, string? Off)> Kinds = new()
    {
        ["PLD"] = ("bt_swd_sld", "swd", "sld"), ["WAR"] = ("bt_2ax_emp", "2ax", null), ["DRK"] = ("bt_2sw_emp", "2sw", null), ["GNB"] = ("bt_2gb_emp", "2gb", null),
        ["WHM"] = ("bt_stf_sld", "stf", null), ["SCH"] = ("bt_2bk_emp", "2bk", null), ["AST"] = ("bt_2gl_emp", "2gl", null), ["SGE"] = ("bt_2ff_emp", "2ff", null),
        ["MNK"] = ("bt_clw_clw", "clw", "clw"), ["DRG"] = ("bt_2sp_emp", "2sp", null), ["NIN"] = ("bt_dgr_dgr", "dgr", "dgr"), ["SAM"] = ("bt_2kt_emp", "2kt", null),
        ["RPR"] = ("bt_2km_emp", "2km", null), ["VPR"] = ("bt_bld_bld", "bld", "bld"), ["BRD"] = ("bt_2bw_emp", "2bw", null), ["MCH"] = ("bt_2gn_emp", "2gn", null),
        ["DNC"] = ("bt_chk_chk", "chk", "chk"), ["BLM"] = ("bt_stf_sld", "stf", null), ["SMN"] = ("bt_2bk_emp", "2bk", null), ["RDM"] = ("bt_2rp_emp", "2rp", null), ["PCT"] = ("bt_brs_plt", "brs", "plt"),
    };

    private const int Drawn = 0, OtherHand = 3;

    // The stance folder, or null when nothing could be put in the hand.
    public static string? Attach(GameData game, Glb glb, Lumina.Excel.ExcelSheet<Item> items, string job, bool oldGear, string race, int[] joints,
        IReadOnlyDictionary<string, int> bones, Dictionary<string, byte[]?> textures, int maxTexture)
    {
        if (!Kinds.TryGetValue(job, out var kind)) return null;
        // With the preset's level 50 gear goes that level's relic, item level 80; UNVERIFIED as a match, no preset names one.
        var item = items.Where(i => i.ModelMain != 0 && i.EquipSlotCategory.ValueNullable?.MainHand == 1 && (!oldGear || (i.LevelEquip == 50 && i.LevelItem.RowId <= 80))
                && (i.ClassJobCategory.ValueNullable?.Name.ToString() ?? "").Split(' ').Contains(job))
            .OrderByDescending(i => i.LevelEquip).ThenByDescending(i => i.LevelItem.RowId).ThenByDescending(i => i.ClassJobCategory.ValueNullable?.Name.ToString() == job).ThenBy(i => i.RowId).FirstOrDefault();
        if (item.RowId == 0) { Console.WriteLine($"  no weapon for {job}"); return null; }
        Console.WriteLine($"  weapon {item.Name}");
        var held = Hold(kind.Main, item.ModelMain, Drawn);
        if (kind.Off is { } off)
        {
            // A paladin's shield is an item of its own.
            var second = off != "sld" ? item.ModelSub : items.Where(i => i.ModelMain != 0 && i.EquipSlotCategory.ValueNullable is { OffHand: 1 } && i.LevelEquip <= item.LevelEquip
                    && i.LevelItem.RowId <= item.LevelItem.RowId && (i.ClassJobCategory.ValueNullable?.Name.ToString() ?? "").Split(' ').Contains(job))
                .OrderByDescending(i => i.LevelItem.RowId).ThenByDescending(i => i.ClassJobCategory.ValueNullable?.Name.ToString() == job).ThenBy(i => i.RowId).FirstOrDefault().ModelMain;
            Hold(off, second, off is "sld" or "plt" ? Drawn : OtherHand);
        }
        return held ? kind.Stance : null;

        bool Hold(string type, ulong model, int state) => Weapons.Hold(game, glb, type, model, Place(game, $"c{race}", type, state), joints, bones, textures, maxTexture);
    }

    // What an NPC's gear row puts in its hands. Returns the stance folder a person holding it stands in.
    public static string? Equip(GameData game, Glb glb, string skeleton, Lumina.Excel.Sheets.NpcEquip gear, int[] joints, IReadOnlyDictionary<string, int> bones,
        Dictionary<string, byte[]?> textures, int maxTexture)
    {
        // A demihuman's own sets of motions tell what it was made to hold.
        string[] made = skeleton[0] == 'd' ? [.. Kinds.Values.Select(k => k.Stance).Append(TwoHanded.Stance).Distinct().Where(s => game.FileExists($"chara/demihuman/{skeleton}/animation/a0001/{s}/resident/demihuman.pap"))] : [];
        string? stance = null;
        foreach (var (model, off) in new[] { (gear.ModelMainHand, false), (gear.ModelOffHand, true) })
        {
            if ((ushort)model == 0) continue;
            var (type, stands) = TypeOf(game, (ushort)model) ?? (made.Length == 1 && !off ? Kinds.Values.Where(k => k.Stance == made[0]).Select(k => ((string, string)?)(k.Main, k.Stance)).FirstOrDefault() : null) ?? (null, null);
            // UNVERIFIED: a weapon no player has goes to the main or the off hand as it is.
            var place = (type is null ? null : Place(game, skeleton, type, Drawn)) ?? (off ? "n_buki_l" : "n_buki_r", Matrix4x4.Identity);
            if (Hold(game, glb, type ?? "weapon", model, place, joints, bones, textures, maxTexture) && !off) stance = stands;
        }
        return stance ?? (made.Length == 1 ? made[0] : null);
    }

    private static readonly (string Type, string Stance) TwoHanded = ("2st", "bt_2st_emp");

    // A weapon model's type and stance, from the players' weapons of the same set.
    private static (string, string)? TypeOf(GameData game, ushort set)
    {
        foreach (var item in game.GetExcelSheet<Item>()!)
        {
            if ((ushort)item.ModelMain != set || item.EquipSlotCategory.ValueNullable is not { } slot || slot.MainHand != 1 && slot.OffHand != 1) continue;
            var job = Kinds.Keys.FirstOrDefault(j => item.ClassJobCategory.ValueNullable is { } c && typeof(ClassJobCategory).GetProperty(j)?.GetValue(c) is true);
            if (job is null) continue;
            // The two-handed arms of thaumaturges and conjurers.
            if (item.ItemUICategory.RowId is 7 or 9) return TwoHanded;
            return (slot.OffHand == 1 ? "sld" : Kinds[job].Main, Kinds[job].Stance);
        }
        return null;
    }

    private static bool Hold(GameData game, Glb glb, string type, ulong model, (string Bone, Matrix4x4 At)? place, int[] joints, IReadOnlyDictionary<string, int> bones,
        Dictionary<string, byte[]?> textures, int maxTexture)
    {
        int set = (ushort)model, body = (ushort)(model >> 16), variant = (ushort)(model >> 32);
        if (set == 0 || place is not { } at || !bones.TryGetValue(at.Bone, out var bone)) return false;
        var folder = $"chara/weapon/w{set:D4}/obj/body/b{body:D4}";
        var path = $"{folder}/model/w{set:D4}b{body:D4}.mdl";
        if (MeshExport.Build(game, glb, path, Imc.Read(game, folder, variant)?.Material ?? variant, textures, maxTexture) is not { } mesh) { Console.WriteLine($"  missing {path}"); return false; }
        glb.Child(joints[bone], Path.GetFileNameWithoutExtension(path), mesh, at.At);
        Console.WriteLine($"  {type} {path} v{variant} on {at.Bone}");
        return true;
    }

    // chara/xls/attachoffset: per weapon type (its three letters stored backwards) and state, a bone, a
    // scale, an offset and a turn.
    private static (string Bone, Matrix4x4 At)? Place(GameData game, string skeleton, string type, int state)
    {
        if (game.GetFile($"chara/xls/attachoffset/{skeleton}.atch")?.Data is not { } d) return null;
        int count = BitConverter.ToUInt16(d, 0), states = BitConverter.ToUInt16(d, 2);
        for (var i = 0; i < count; i++)
        {
            if (new string(Encoding.ASCII.GetString(d, 4 + i * 4, 4).TrimEnd('\0').Reverse().ToArray()) != type) continue;
            var at = 4 + count * 4 + 32 + (i * states + state) * 32;
            float F(int n) => BitConverter.ToSingle(d, at + 4 + n * 4);
            var name = BitConverter.ToInt32(d, at);
            var bone = Encoding.ASCII.GetString(d, name, Array.IndexOf(d, (byte)0, name) - name);
            // UNVERIFIED turn order; the drawn states used here have none, but the palette's.
            return (bone, Matrix4x4.CreateScale(F(0)) * Matrix4x4.CreateRotationX(F(4)) * Matrix4x4.CreateRotationY(F(5)) * Matrix4x4.CreateRotationZ(F(6)) * Matrix4x4.CreateTranslation(F(1), F(2), F(3)));
        }
        return null;
    }
}
