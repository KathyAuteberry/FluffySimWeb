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
                Lumina.Data.Parsing.Layer.LayerCommon.VFXInstanceObject v => $"{v.AssetPath} scale={o.Transform.Scale.X:0.##}",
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
        foreach (var me in r.Meshes)
        {
            Console.WriteLine($"  read pos={me.Positions.Length} idx={me.Indices.Length} mat={me.Material}");
            if (me.Colors is { } c)
            {
                var min = c.Aggregate(System.Numerics.Vector4.Min); var max = c.Aggregate(System.Numerics.Vector4.Max);
                var avg = c.Aggregate(System.Numerics.Vector4.Add) / c.Length;
                Console.WriteLine($"    colour min {min} max {max} avg {avg}");
            }
        }
        for (var i = 0; i < m.Declarations.Length && i < 3; i++)
            Console.WriteLine($"  decl {i}: " + string.Join(" ", m.Declarations[i].Select(e => $"u{e.Usage}/{e.UsageIndex} t{e.Type} s{e.Stream}@{e.Offset}")));
    }
}

// How far a race's deformer moves each listed parent race's bind pose from the race's own.
static class PbdProbe
{
    public static void Run(Lumina.GameData game, int race, int[] parents)
    {
        var pbd = new Pbd(game.GetFile("chara/xls/boneDeformer/human.pbd")!.Data);
        Console.WriteLine($"c{race:D4} parent c{pbd.Parent(race):D4}");
        System.Numerics.Vector3[] World(int r)
        {
            var sk = Skeleton.FromSklb(game.GetFile($"chara/human/c{r:D4}/skeleton/base/b0001/skl_c{r:D4}b0001.sklb")!.Data);
            var w = new System.Numerics.Matrix4x4[sk.Names.Length];
            for (var i = 0; i < w.Length; i++)
            {
                var l = System.Numerics.Matrix4x4.CreateScale(sk.Scales[i]) * System.Numerics.Matrix4x4.CreateFromQuaternion(sk.Rotations[i]) * System.Numerics.Matrix4x4.CreateTranslation(sk.Translations[i]);
                w[i] = sk.Parents[i] >= 0 ? l * w[sk.Parents[i]] : l;
            }
            return w.Select(m => m.Translation).ToArray();
        }
        var target = Skeleton.FromSklb(game.GetFile($"chara/human/c{race:D4}/skeleton/base/b0001/skl_c{race:D4}b0001.sklb")!.Data);
        var tw = World(race);
        foreach (var p in parents)
        {
            var sk = Skeleton.FromSklb(game.GetFile($"chara/human/c{p:D4}/skeleton/base/b0001/skl_c{p:D4}b0001.sklb")!.Data);
            var pw = World(p);
            var chain = pbd.Path(p, race);
            if (chain is null) { Console.WriteLine($"  from c{p:D4}: not an ancestor"); continue; }
            var index = sk.Names.Select((n, i) => (n, i)).GroupBy(x => x.n).ToDictionary(g => g.Key, g => g.First().i);
            double before = 0, after = 0; var n = 0;
            foreach (var bone in new[] { "j_kosi", "j_te_l", "j_te_r", "j_asi_d_l", "j_asi_e_l", "j_kubi", "j_kao", "j_ude_b_l" })
            {
                var ti = Array.IndexOf(target.Names, bone); var pi = Array.IndexOf(sk.Names, bone);
                if (ti < 0 || pi < 0) continue;
                var v = pw[pi];
                foreach (var d in chain) v = System.Numerics.Vector3.Transform(v, Pbd.For(d, bone, sk, index));
                before += (pw[pi] - tw[ti]).Length(); after += (v - tw[ti]).Length(); n++;
                Console.WriteLine($"  {bone}: parent {pw[pi]:F3} deformed {v:F3} own {tw[ti]:F3}");
            }
            Console.WriteLine($"  from c{p:D4}: mean miss {before / n:F3} -> {after / n:F3}");
        }
    }
}
