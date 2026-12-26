using Lumina;

// Says, for lines of "<BNpcBase id or 0 for a player> cast|act|tl <row>", which animation file the game
// plays and whether it exists for that skeleton.
static class MotionProbe
{
    public static void Run(GameData game, string file)
    {
        var actions = game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!;
        var timelines = game.GetExcelSheet<Lumina.Excel.Sheets.ActionTimeline>()!;
        foreach (var line in File.ReadLines(file))
        {
            var f = line.Split(' '); var npc = uint.Parse(f[0]); var id = uint.Parse(f[2]);
            var a = f[1] == "tl" ? default : actions.GetRowOrDefault(id);
            var tl = f[1] switch { "cast" => a?.AnimationStart.ValueNullable?.Name.ValueNullable, "act" => a?.AnimationEnd.ValueNullable, _ => timelines.GetRowOrDefault(id) };
            var key = tl?.Key.ToString() ?? "";
            var skl = npc == 0 ? "c0801" : Bnpc.SkeletonOf(game, npc) ?? "-";
            var found = key == "" ? "" : string.Join(",", Paths(key, skl).Where(game.FileExists));
            Console.WriteLine($"{npc}\t{skl}\t{f[1]}\t{id}\t{a?.Name}\t{key}\t{found}\tslot {tl?.Slot} load {tl?.LoadType} loop {tl?.IsLoop} type {tl?.Type}");
        }
    }

    private static IEnumerable<string> Paths(string key, string skl)
    {
        if (skl == "-") yield break;
        var kind = skl[0] switch { 'm' => "monster", 'd' => "demihuman", _ => "human" };
        var root = $"chara/{kind}/{skl}/animation/a0001/bt_common";
        yield return $"{root}/{key.Replace("[SKL_ID]", skl)}.pap";
        yield return $"{root}/resident/{key.Split('/')[^1]}.pap";
    }

    public static void Names(GameData game, string path)
    {
        if (game.GetFile(path) is not { } f || f.Data.Length < 33) { Console.WriteLine($"{path}: none"); return; }
        Console.WriteLine($"{path}: {string.Join(" ", Pap.Animations(f.Data).Select(i => i.Name))}");
    }

    // Every file of a folder, by hash since the game's archives keep no names, with a PAP's animations.
    public static void Folder(GameData game, string folder)
    {
        var want = GameData.ParseFilePath(folder.TrimEnd('/') + "/x").FolderHash;
        var n = 0;
        foreach (var category in game.Repositories.Values.SelectMany(r => r.Categories.Values).SelectMany(c => c))
            foreach (var (hash, entry) in category.IndexHashTableEntries ?? [])
            {
                if ((uint)(hash >> 32) != want) continue;
                n++;
                var data = category.GetFile<Lumina.Data.FileResource>(entry.DataFileId, entry.Offset).Data;
                var names = data.Length > 32 && System.Text.Encoding.ASCII.GetString(data, 0, 4) == "pap " ? string.Join(" ", Pap.Animations(data).Select(i => i.Name)) : "";
                Console.WriteLine($"  {(uint)hash:X8} {data.Length} {names}");
            }
        Console.WriteLine($"{folder}: {n} files");
    }
}
