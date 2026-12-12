using System.Numerics;
using System.Text.Json;
using Lumina;
using Lumina.Data.Files;
using Lumina.Data.Parsing.Layer;
using Lumina.Models.Models;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// FluffySimWeb asset extractor: reads the user's own game install and writes browser-ready
// assets into web/public/assets. Nothing it writes may be committed or published.
//
//   extract [--game <sqpack>] [--out <dir>] icons
//   extract [--game <sqpack>] [--out <dir>] arena <territoryId> [--center x,z] [--radius r] [--layers a,b] [--list]
//   extract [--game <sqpack>] [--out <dir>] bnpc <BNpcBase id,...>
//   extract [--game <sqpack>] [--out <dir>] human <ClassJob id,...>
//   extract [--game <sqpack>] [--out <dir>] music <BGM id,...>
//   extract [--game <sqpack>] [--out <dir>] dump <FluffySim.Dump output dir> [--filter text]
//   extract [--list] debug <game path>...
//   extract probe <TypeSuffix>...
//   extract pbd <race> <ancestor race>...   how well a race deformer fits ancestors' bodies
//   extract mtrl <material path>...   shader, textures and constants

if (args.Length > 1 && args[0] == "sheet") { SheetDump.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1], args.Length > 2 ? uint.Parse(args[2]) : null); return 0; }
if (args.Length > 1 && args[0] == "sgb") { SgbTree.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1]); return 0; }
if (args.Length > 2 && args[0] == "save") { var g = new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }); foreach (var p in args[2..]) { var f = g.GetFile(p); if (f is null) { Console.WriteLine($"missing {p}"); continue; } File.WriteAllBytes(Path.Combine(args[1], Path.GetFileName(p)), f.Data); } return 0; }
if (args.Length > 1 && args[0] == "mdl") { MdlProbe.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1]); return 0; }
if (args.Length > 1 && args[0] == "mtrl") { var g = new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }); foreach (var p in args[1..]) { if (g.GetFile(p) is not { } mf) { Console.WriteLine($"missing {p}"); continue; } var m = Materials.Parse(mf.Data); Console.WriteLine($"{p}: {m.Shader} [{string.Join(", ", m.Textures)}]"); var lm = g.GetFile<Lumina.Data.Files.MtrlFile>(p)!; foreach (var c in lm.Constants) Console.WriteLine($"    {c.ConstantId:X8} = {string.Join(", ", lm.ShaderValues.Skip(c.ValueOffset / 4).Take(c.ValueSize / 4).Select(v => v.ToString("0.###")))}"); Console.WriteLine("    keys " + string.Join(" ", lm.ShaderKeys.Select(k => $"{k.Category:X8}={k.Value:X8}"))); } return 0; }
if (args.Length > 2 && args[0] == "pbd") { PbdProbe.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), int.Parse(args[1]), args[2..].Select(int.Parse).ToArray()); return 0; }
if (args.Length > 0 && args[0] == "probe") { foreach (var a in args.Skip(1)) Probe.Dump(a); return 0; }

var opts = Options.Parse(args);
var game = new GameData(opts.Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false });
Directory.CreateDirectory(opts.Out);
switch (opts.Command)
{
    case "icons": Icons.Run(game, opts); break;
    case "arena": Arena.Run(game, opts); break;
    case "bnpc": Bnpc.Run(game, opts); break;
    case "human": Human.Run(game, opts, new Dictionary<uint, Human.Preset>()); break;
    case "vfx": Vfx.Run(game, opts); break;
    case "music": Music.Run(game, opts, opts.Positional.SelectMany(a => a.Split(',')).Select(uint.Parse)); break;
    case "dump": FromDump.Run(game, opts); break;
    case "debug": DebugCmd.Run(game, opts); break;
    default: Console.Error.WriteLine("usage: extract [--game dir] [--out dir] icons | arena <territory> [--list]"); return 1;
}
return 0;

sealed class Options
{
    public string Game = Environment.GetEnvironmentVariable("FFXIV_SQPACK")
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local/share/dev.goats.xivlauncher/ffxiv/game/sqpack");
    public string Out = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../web/public/assets"));
    public string Command = "";
    public List<string> Positional = [];
    public Vector2? Center;
    public float Radius = 60f;
    public HashSet<string>? Layers;
    public HashSet<string> SkipLayers = [];
    public bool List;
    public int MaxTexture = 1024;
    public string? Filter;
    public List<uint> Actions = [];

    public Options With(string positional, System.Numerics.Vector2? center = null, float? radius = null)
    {
        var o = (Options)MemberwiseClone();
        o.Positional = [positional];
        o.Center = center ?? Center;
        o.Radius = radius ?? Radius;
        return o;
    }

    public static Options Parse(string[] args)
    {
        var o = new Options();
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--game": o.Game = args[++i]; break;
                case "--out": o.Out = Path.GetFullPath(args[++i]); break;
                case "--center": var c = args[++i].Split(',').Select(float.Parse).ToArray(); o.Center = new(c[0], c[1]); break;
                case "--radius": o.Radius = float.Parse(args[++i]); break;
                case "--layers": o.Layers = args[++i].Split(',').ToHashSet(); break;
                case "--skip-layers": o.SkipLayers = args[++i].Split(',').ToHashSet(); break;
                case "--max-texture": o.MaxTexture = int.Parse(args[++i]); break;
                case "--list": o.List = true; break;
                case "--filter": o.Filter = args[++i]; break;
                default: if (o.Command == "") o.Command = args[i]; else o.Positional.Add(args[i]); break;
            }
        }
        return o;
    }
}

static class Icons
{
    public static void Run(GameData game, Options opts)
    {
        var dir = Path.Combine(opts.Out, "icons");
        Directory.CreateDirectory(dir);
        var wanted = new SortedSet<uint>();
        foreach (var s in game.GetExcelSheet<Lumina.Excel.Sheets.Status>()!)
        {
            if (s.Icon == 0) continue;
            for (uint k = 0; k < Math.Max(1, (int)s.MaxStacks); k++) wanted.Add(s.Icon + k);
        }
        foreach (var job in game.GetExcelSheet<Lumina.Excel.Sheets.ClassJob>()!)
        {
            wanted.Add(62100 + job.RowId);
            wanted.Add(62000 + job.RowId);
        }
        // Waymarks (A-D, 1-4) and the party-list role icons.
        for (uint i = 61241; i <= 61248; i++) wanted.Add(i);
        // Party signs over heads, in Marker sheet order.
        var markers = new SortedDictionary<uint, object>();
        foreach (var m in game.GetExcelSheet<Lumina.Excel.Sheets.Marker>()!)
        {
            if (m.Icon == 0) continue;
            wanted.Add((uint)m.Icon);
            markers[m.RowId] = new { icon = m.Icon, name = m.Name.ToString() };
        }
        File.WriteAllText(Path.Combine(dir, "markers.json"), JsonSerializer.Serialize(markers));
        var written = 0;
        foreach (var icon in wanted)
        {
            var target = Path.Combine(dir, $"{icon:D6}.png");
            if (File.Exists(target)) { written++; continue; }
            var folder = icon / 1000 * 1000;
            var tex = game.GetFile<TexFile>($"ui/icon/{folder:D6}/{icon:D6}_hr1.tex") ?? game.GetFile<TexFile>($"ui/icon/{folder:D6}/{icon:D6}.tex");
            if (tex is null) continue;
            File.WriteAllBytes(target, Png.FromBgra(tex.ImageData, tex.Header.Width, tex.Header.Height));
            written++;
        }
        File.WriteAllText(Path.Combine(dir, "manifest.json"), JsonSerializer.Serialize(new { count = written }));
        Console.WriteLine($"icons: {written} written to {dir}");
    }
}
