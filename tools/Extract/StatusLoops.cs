using System.Text.Json;
using Lumina;

// Some statuses name their looping effect by parameter: a StatusLoopVFX row, instead of the row's own VFX. Ultimate
// Relativity's hourglasses tell so which way they turn. All rows are listed in vfx/loops.json (row → effects).
static class StatusLoops
{
    public static void Run(GameData game, Options opts)
    {
        var rows = game.GetExcelSheet<Lumina.Excel.Sheets.StatusLoopVFX>()!.Select(r => (r.RowId, Paths: Of(r).ToArray())).Where(r => r.Paths.Length > 0);
        Directory.CreateDirectory(Path.Combine(opts.Out, "vfx"));
        File.WriteAllText(Path.Combine(opts.Out, "vfx", "loops.json"), JsonSerializer.Serialize(rows.ToDictionary(r => r.RowId.ToString(), r => r.Paths)));
    }

    public static IEnumerable<string> Effects(GameData game, IEnumerable<uint> rows)
        => rows.SelectMany(id => game.GetExcelSheet<Lumina.Excel.Sheets.StatusLoopVFX>()!.GetRowOrDefault(id) is { } row ? Of(row) : []);

    private static IEnumerable<string> Of(Lumina.Excel.Sheets.StatusLoopVFX row)
        => row.VFX.Where(v => v.RowId != 0 && v.IsValid && !v.Value.Location.IsEmpty).Select(v => Vfx.CommonPath(v.Value.Location.ToString()));
}
