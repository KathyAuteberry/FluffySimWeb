using System.Text.Encodings.Web;
using System.Text.Json;
using Lumina;
using Lumina.Data;
using Lumina.Excel;
using Lumina.Text.ReadOnly;
using S = Lumina.Excel.Sheets;

// The game's own names in another language, for a page that isn't in English: names/<language>.json.
//   action, status, about (a status's description), job by row; duty by territory;
//   npc and word by the English name, for texts that come without a row.
static class Names
{
    // The server sends some names with the fight; the files hold only a placeholder for them.
    private const string Sent = "_rsv_";
    private static readonly JsonSerializerOptions Plain = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static void Run(GameData game, Options opts, string language)
    {
        var other = language switch { "ja" => Language.Japanese, _ => throw new ArgumentException($"no names in {language}") };
        ExcelSheet<T> In<T>(Language l) where T : struct, IExcelRow<T> => game.GetExcelSheet<T>(l) ?? throw new InvalidDataException($"no {l} {typeof(T).Name} sheet");
        SortedDictionary<uint, string> Read<T>(Func<T, ReadOnlySeString> text, Func<T, uint> key, params Dictionary<string, Dictionary<string, int>>[] pairs) where T : struct, IExcelRow<T>
        {
            var english = In<T>(Language.English);
            var all = new SortedDictionary<uint, string>();
            foreach (var row in In<T>(other))
            {
                var name = text(row).ToString();
                if (name.Length == 0 || name.Contains(Sent) || key(row) == 0) continue;
                all[key(row)] = name;
                if (english.GetRowOrDefault(row.RowId) is not { } same || text(same).ToString() is not { Length: > 0 } word) continue;
                foreach (var pair in pairs)
                {
                    var seen = pair.TryGetValue(word, out var known) ? known : pair[word] = [];
                    seen[name] = seen.GetValueOrDefault(name) + 1;
                }
            }
            return all;
        }

        Dictionary<string, Dictionary<string, int>> words = [], npcs = [];
        var action = Read<S.Action>(r => r.Name, r => r.RowId, words);
        var status = Read<S.Status>(r => r.Name, r => r.RowId, words);
        Read<S.BNpcName>(r => r.Singular, r => r.RowId, words, npcs);
        var about = Read<S.Status>(r => r.Description, r => r.RowId);
        var job = Read<S.ClassJob>(r => r.Name, r => r.RowId);
        var duty = Read<S.ContentFinderCondition>(r => r.Name, r => r.TerritoryType.RowId);
        // One English name can stand for several; what isn't the same nearly everywhere stays English.
        SortedDictionary<string, string> Agreed(Dictionary<string, Dictionary<string, int>> pairs)
        {
            var agreed = new SortedDictionary<string, string>(StringComparer.Ordinal);
            foreach (var (word, seen) in pairs)
                if (seen.MaxBy(s => s.Value) is var (name, times) && times * 3 >= seen.Values.Sum() * 2) agreed[word] = name;
            return agreed;
        }
        if (action.Count == 0 || status.Count == 0) throw new InvalidDataException($"this game has no {other} names");

        Directory.CreateDirectory(Path.Combine(opts.Out, "names"));
        File.WriteAllText(Path.Combine(opts.Out, "names", $"{language}.json"),
            JsonSerializer.Serialize(new { action, status, about, job, duty, npc = Agreed(npcs), word = Agreed(words) }, Plain));
        Console.WriteLine($"names: {language}, {action.Count} actions, {status.Count} statuses, {duty.Count} duties");
    }
}
