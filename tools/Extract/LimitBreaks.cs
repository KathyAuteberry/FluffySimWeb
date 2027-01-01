using Lumina;
using Lumina.Excel.Sheets;
using Action = Lumina.Excel.Sheets.Action;

// Every limit break a player may use where a fight gives the party a gauge, whatever job they bring.
static class LimitBreaks
{
    private static readonly uint[] Jobs = [19, 20, 21, 22, 23, 24, 25, 27, 28, 30, 31, 32, 33, 34, 35, 37, 38, 39, 40, 41, 42];

    // What FluffySim's JobActions puts on the party for a tank's third.
    private static readonly uint[] TankStatuses = [196, 863, 864, 1931];
    public static uint[] Statuses(IEnumerable<uint> levels) => levels.Contains(3u) ? TankStatuses : [];

    private static uint Of(ClassJob job, uint level) => level switch { 1 => job.LimitBreak1.RowId, 2 => job.LimitBreak2.RowId, 3 => job.LimitBreak3.RowId, _ => 0 };

    public static uint[] At(GameData game, IEnumerable<uint> levels)
        => [.. levels.SelectMany(l => Jobs.Select(j => Of(game.GetExcelSheet<ClassJob>()!.GetRow(j), l))).Where(id => id != 0).Distinct().Order()];

    public static bool Is(Action a) => a.ActionCategory.RowId == 9;

    // Who uses it, by job, and how many bars it takes.
    public static (uint[] Jobs, uint Bars) Users(GameData game, uint action)
    {
        var sheet = game.GetExcelSheet<ClassJob>()!;
        for (var level = 1u; level <= 3; level++)
            if (Jobs.Where(j => Of(sheet.GetRow(j), level) == action).ToArray() is { Length: > 0 } users) return (users, level);
        return ([], 0);
    }

    public static (string Start, string Loop, string End) Keys(Action a)
    {
        var start = a.AnimationStart.ValueNullable?.Name.ValueNullable?.Key.ToString() ?? "";
        return (start, start.EndsWith("_start") ? start[..^6] + "_loop" : "", a.AnimationEnd.ValueNullable?.Key.ToString() ?? "");
    }
}
