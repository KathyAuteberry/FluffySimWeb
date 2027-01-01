using System.Text.Encodings.Web;
using System.Text.Json;
using Lumina;
using Lumina.Data;
using Lumina.Text.ReadOnly;
using S = Lumina.Excel.Sheets;

// What bosses and bystanders say in the fights, in one language: lines/<language>.json.
//   talk by InstanceContentTextData row, yell and how long its bubble stays by NpcYell row, name by BNpcName row.
static class Lines
{
    private static readonly JsonSerializerOptions Plain = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static void Run(GameData game, string outDir, Recipe recipe, string language)
    {
        var spoken = language switch { "en" => Language.English, "ja" => Language.Japanese, _ => throw new ArgumentException($"no lines in {language}") };
        SortedDictionary<uint, string> Read<T>(IEnumerable<uint> rows, Func<T, ReadOnlySeString> text) where T : struct, Lumina.Excel.IExcelRow<T>
        {
            var sheet = game.GetExcelSheet<T>(spoken);
            var all = new SortedDictionary<uint, string>();
            foreach (var row in rows)
                if (sheet?.GetRowOrDefault(row) is { } found && text(found).ExtractText() is { Length: > 0 } line && !line.Contains(Names.Sent)) all[row] = line;
            return all;
        }
        var talk = Read<S.InstanceContentTextData>(recipe.Talks, r => r.Text);
        var yell = Read<S.NpcYell>(recipe.Yells, r => r.Text);
        var name = Read<S.BNpcName>(recipe.Speakers, r => r.Singular);
        var yells = game.GetExcelSheet<S.NpcYell>(spoken);
        var stays = yell.Keys.ToDictionary(row => row, row => yells!.GetRow(row).BalloonTime);
        Directory.CreateDirectory(Path.Combine(outDir, "lines"));
        File.WriteAllText(Path.Combine(outDir, "lines", $"{language}.json"), JsonSerializer.Serialize(new { talk, yell, stays, name }, Plain));
        Console.WriteLine($"lines: {language}, {talk.Count} of {recipe.Talks.Count} talks, {yell.Count} of {recipe.Yells.Count} yells, {name.Count} names");
    }
}
