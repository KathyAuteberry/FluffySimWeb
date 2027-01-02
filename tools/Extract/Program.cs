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
//   extract [--game <sqpack>] [--out <dir>] mapstates <territoryId>   only which pieces its map effects show
//   extract [--game <sqpack>] [--out <dir>] bnpc <BNpcBase id,...>
//   extract eobj <EObj id,...>   effects of event objects' shared groups
//   extract [--game <sqpack>] [--out <dir>] human <ClassJob id,...>
//   extract [--game <sqpack>] [--out <dir>] binds <skeleton,...>   only their bind points, as m0640 or c0801
//   extract [--game <sqpack>] [--out <dir>] sheets   the game sheets the simulator reads
//   extract [--game <sqpack>] [--out <dir>] names   the game's Japanese names
//   extract [--game <sqpack>] [--out <dir>] music <BGM id,...>
//   extract [--game <sqpack>] [--out <dir>] dump <FluffySim.Dump output dir> [--filter text]
//   extract [--game <sqpack>] [--out <dir>] items <FluffySim.Dump output dir> <item>...   only these (Items.cs), as bnpc/13117 or humans/24
//   extract [--list] debug <game path>...
//   extract probe <TypeSuffix>...
//   extract pbd <race> <ancestor race>...   how well a race deformer fits ancestors' bodies
//   extract mtrl <material path>...   shader, textures and constants
//   extract tex <out dir> <texture path>...   a texture as PNG

if (args.Length > 1 && args[0] == "sheet") { SheetDump.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1], args.Length > 2 ? uint.Parse(args[2]) : null); return 0; }
if (args.Length > 1 && args[0] == "sgb") { SgbTree.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1]); return 0; }
if (args.Length > 2 && args[0] == "save") { var g = new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }); foreach (var p in args[2..]) { var f = g.GetFile(p); if (f is null) { Console.WriteLine($"missing {p}"); continue; } File.WriteAllBytes(Path.Combine(args[1], Path.GetFileName(p)), f.Data); } return 0; }
if (args.Length > 1 && args[0] == "mdl") { MdlProbe.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1]); return 0; }
if (args.Length > 1 && args[0] == "mtrl") { var g = new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }); foreach (var p in args[1..]) { if (g.GetFile(p) is not { } mf) { Console.WriteLine($"missing {p}"); continue; } var m = Materials.Parse(mf.Data); Console.WriteLine($"{p}: {m.Shader} flags {Materials.Flags(mf.Data):X} [{string.Join(", ", m.Textures)}]"); if (m.Table is not null) for (var r = 0; r < m.Table.Length; r++) Console.WriteLine($"    row {r}: colour {m.Table[r]:0.##}, glow {m.Glow![r]:0.##}, shine {m.Shine![r]:0.##}"); var lm = g.GetFile<Lumina.Data.Files.MtrlFile>(p)!; foreach (var c in lm.Constants) Console.WriteLine($"    {c.ConstantId:X8} = {string.Join(", ", lm.ShaderValues.Skip(c.ValueOffset / 4).Take(c.ValueSize / 4).Select(v => v.ToString("0.###")))}"); Console.WriteLine("    keys " + string.Join(" ", lm.ShaderKeys.Select(k => $"{k.Category:X8}={k.Value:X8}"))); } return 0; }
if (args.Length > 2 && args[0] == "tex") { var g = new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }); foreach (var p in args[2..]) { if (g.GetFile<TexFile>(p) is not { } t) { Console.WriteLine($"missing {p}"); continue; } File.WriteAllBytes(Path.Combine(args[1], Path.GetFileNameWithoutExtension(p) + ".png"), Png.FromBgra(t.ImageData, t.Header.Width, t.Header.Height)); } return 0; }
if (args.Length > 2 && args[0] == "pbd") { PbdProbe.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), int.Parse(args[1]), args[2..].Select(int.Parse).ToArray()); return 0; }
if (args.Length > 1 && args[0] == "lights") { Lights.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1..]); return 0; }
if (args.Length > 1 && args[0] == "motion") { MotionProbe.Run(new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }), args[1]); return 0; }
if (args.Length > 1 && args[0] == "ls") { var g = new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }); foreach (var p in args[1..]) MotionProbe.Folder(g, p); return 0; }
if (args.Length > 1 && args[0] == "pap") { var g = new GameData(Options.Parse([]).Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false }); foreach (var p in args[1..]) MotionProbe.Names(g, p); return 0; }
if (args.Length > 0 && args[0] == "probe") { foreach (var a in args.Skip(1)) Probe.Dump(a); return 0; }

var opts = Options.Parse(args);
var game = new GameData(opts.Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false });
Directory.CreateDirectory(opts.Out);
switch (opts.Command)
{
    case "sheets": Sheets.Run(game, opts.Out); break;
    case "names": Names.Run(game, opts, "ja"); break;
    case "lines": foreach (var l in new[] { "en", "ja" }) Lines.Run(game, opts.Out, FromDump.RecipeOf(game, opts.Positional[0]), l); break;
    case "icons": Icons.Run(game, opts); break;
    case "arena": Arena.Run(game, opts); break;
    case "mapstates": Arena.Run(game, opts, statesOnly: true); break;
    case "bnpc": Vfx.Run(game, opts.With(string.Join(',', Bnpc.Run(game, opts)))); break;
    case "human": opts.Actions = [.. Human.Buttons]; Human.Run(game, opts, new Dictionary<uint, Human.Preset>()); break;
    case "vfx": Vfx.Run(game, opts); break;
    case "binds": foreach (var s in opts.Positional.SelectMany(a => a.Split(','))) Eid.Add(game, s); break;
    case "eobj": Vfx.Run(game, opts.With(string.Join(',', EObjs.Run(game, opts, opts.Positional.SelectMany(a => a.Split(',')).Select(uint.Parse))))); break;
    case "music": Music.Run(game, opts, opts.Positional.SelectMany(a => a.Split(',')).Select(uint.Parse)); break;
    case "dump": FromDump.Run(game, opts); break;
    case "items": { var recipe = FromDump.RecipeOf(game, opts.Positional[0]); foreach (var item in opts.Positional.Skip(1)) { Items.Make(game, opts, recipe, item); Items.Keep(opts.Out); } break; }
    case "debug": DebugCmd.Run(game, opts); break;
    default: Console.Error.WriteLine("usage: extract [--game dir] [--out dir] icons | arena <territory> [--list]"); return 1;
}
if (opts.Command != "dump") Items.Keep(opts.Out);
return 0;
