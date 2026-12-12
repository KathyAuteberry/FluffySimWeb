using System.Reflection;
static class Probe
{
    public static void Dump(string typeName)
    {
        var t = typeof(Lumina.GameData).Assembly.GetTypes().Where(x => x.FullName!.EndsWith(typeName)).ToList();
        foreach (var type in t)
        {
            Console.WriteLine($"== {type.FullName}");
            foreach (var m in type.GetMembers(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly))
                Console.WriteLine("  " + m);
        }
    }
}

// Prints a sheet's rows (or subrows) with every scalar column, for finding how game data links up.
static class SheetDump
{
    public static void Run(Lumina.GameData game, string name, uint? only)
    {
        var type = typeof(Lumina.Excel.Sheets.Action).Assembly.GetType("Lumina.Excel.Sheets." + name) ?? throw new ArgumentException(name);
        var isSub = type.GetInterfaces().Any(i => i.Name.StartsWith("IExcelSubrow"));
        var getter = typeof(Lumina.GameData).GetMethods().First(m => m.Name == (isSub ? "GetSubrowExcelSheet" : "GetExcelSheet") && m.GetParameters().Length == 2);
        var sheet = (System.Collections.IEnumerable)getter.MakeGenericMethod(type).Invoke(game, [null, null])!;
        foreach (var row in sheet)
        {
            IEnumerable<object> items = isSub ? ((System.Collections.IEnumerable)row).Cast<object>() : [row];
            foreach (var item in items)
            {
                var id = (uint)type.GetProperty("RowId")!.GetValue(item)!;
                if (only is { } o && id != o) continue;
                var cols = type.GetProperties().Where(p => p.Name != "ExcelPage").Select(p =>
                {
                    object? v; try { v = p.GetValue(item); } catch { return null; }
                    if (v is null) return null;
                    var rid = v.GetType().GetProperty("RowId");
                    if (v.GetType().Name.StartsWith("RowRef")) v = rid?.GetValue(v);
                    return v is string or ValueType or Lumina.Text.ReadOnly.ReadOnlySeString ? $"{p.Name}={v}" : null;
                }).Where(x => x != null);
                Console.WriteLine(string.Join(" ", cols));
            }
        }
    }
}
