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

static class SgbTree
{
    public static void Run(Lumina.GameData game, string path, int depth = 0)
    {
        var sgb = game.GetFile<Lumina.Data.Files.SgbFile>(path);
        if (sgb is null) { Console.WriteLine(new string(' ', depth * 2) + "missing " + path); return; }
        foreach (var g in sgb.LayerGroups)
        foreach (var l in g.Layers)
        foreach (var o in l.InstanceObjects)
        {
            var asset = o.Object switch
            {
                Lumina.Data.Parsing.Layer.LayerCommon.BGInstanceObject b => b.AssetPath,
                Lumina.Data.Parsing.Layer.LayerCommon.SharedGroupInstanceObject s => s.AssetPath,
                _ => "",
            };
            Console.WriteLine($"{new string(' ', depth * 2)}{o.AssetType} id={o.InstanceId:X} {asset}");
            if (o.Object is Lumina.Data.Parsing.Layer.LayerCommon.SharedGroupInstanceObject sg && depth < 5) Run(game, sg.AssetPath, depth + 1);
        }
    }
}

static class MdlProbe
{
    public static void Run(Lumina.GameData game, string path)
    {
        var m = Mdl.Parse(game.GetFile(path)!.Data);
        Console.WriteLine($"v{m.Version:X} lods {string.Join(" ", m.Lods.Select(l => $"[{l.MeshIndex}+{l.MeshCount} x{string.Join('/', l.Extra)} v{l.VertexDataOffset} i{l.IndexDataOffset}]"))} meshes {m.Meshes.Length} mats {string.Join(",", m.Materials)}");
        foreach (var me in m.Meshes) Console.WriteLine($"  vc={me.VertexCount} ic={me.IndexCount} mat={me.MaterialIndex}");
        var r = new MdlReader(m);
        foreach (var me in r.Meshes) Console.WriteLine($"  read pos={me.Positions.Length} idx={me.Indices.Length}");
    }
}
