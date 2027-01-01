using System.Diagnostics;
using System.Numerics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Lumina;

// What the extractor makes, one item at a time: "sheets", "names/ja", "icons", "tables", "territory/1238", "bnpc/17833",
// "humans/24", "limit/205", "bgm/999", or an effect, texture or sound by its game path. An item always comes out the same,
// whichever fight asked for it, so fights share items and each can be made, compared and thrown away alone.
static class Items
{
    // What every fight needs.
    public static readonly string[] Common = ["sheets", "names/ja", "icons", "tables", Vfx.Aim, .. Vfx.Waymarks];

    // The items the one being made asks for, and the lines it adds to lists that many items share.
    private static readonly SortedSet<string> uses = [];
    private static readonly SortedDictionary<string, SortedDictionary<string, JsonNode?>> lines = [];

    public static void Uses(string item) { if (Path.GetExtension(item) is ".avfx" or ".atex" or ".tex" or ".scd") uses.Add(item); }

    public static void Line(string list, string key, object value)
        => (lines.TryGetValue(list, out var l) ? l : lines[list] = [])[key] = JsonSerializer.SerializeToNode(value, value.GetType());

    public sealed record Made(SortedSet<string> Uses, SortedDictionary<string, SortedDictionary<string, JsonNode?>> Lines);

    // Writes the item's files into opts.Out.
    public static Made Make(GameData game, Options opts, Recipe recipe, string item)
    {
        uses.Clear();
        lines.Clear();
        Materials.Forget();
        opts = opts.With("");
        opts.Actions = recipe.Actions;
        var (kind, name) = item.Split('/') is [var k, var n] ? (k, n) : (item, "");
        switch (kind)
        {
            case "sheets": Sheets.Run(game, opts.Out); Lines.Run(game, opts.Out, recipe, "en"); break;
            case "names": Names.Run(game, opts, name); Lines.Run(game, opts.Out, recipe, name); break;
            case "icons": Icons.Run(game, opts); break;
            case "tables":
                Vfx.WriteIndex(game, opts, recipe.Absent);
                EObjs.Run(game, opts, recipe.EObjs);
                StatusLoops.Run(game, opts);
                Tmb.Run(game, opts, recipe.Actions, recipe.Timelines, recipe.Bnpcs.Keys.Select(b => Bnpc.SkeletonOf(game, b)).OfType<string>().ToHashSet());
                uses.Clear();
                break;
            case "territory": Arena.Run(game, opts.With(name, [.. recipe.Arenas[uint.Parse(name)].Select(c => new Vector2(c[0], c[1]))], Recipe.ArenaRadius)).ToList().ForEach(Uses); break;
            case "bnpc":
                var npc = recipe.Bnpcs[uint.Parse(name)];
                (opts.ActionsOf, opts.TimelinesOf) = (new() { [uint.Parse(name)] = npc.Actions }, new() { [uint.Parse(name)] = npc.Timelines });
                Bnpc.Run(game, opts.With(name)).ToList().ForEach(Uses);
                break;
            case "humans": Human.Run(game, opts.With(name), recipe.Party.ToDictionary(p => (uint)p.ClassJob)); break;
            case "limit": Human.Limit(game, opts, uint.Parse(name)); break;
            case "eobj": EObjs.WriteModels(game, opts, uint.Parse(name)); break;
            case "bgm": Music.Run(game, opts, [uint.Parse(name)]); break;
            default:
                if (item.EndsWith(".avfx")) Vfx.One(game, item, opts);
                else if (item.EndsWith(".scd")) Sounds.One(game, item, opts);
                else Vfx.Texture(game, item, opts);
                break;
        }
        return new([.. uses], new(lines.ToDictionary(l => l.Key, l => l.Value)));
    }

    // Adds the lines of what was made to the lists in a folder.
    public static void Keep(string folder, SortedDictionary<string, SortedDictionary<string, JsonNode?>>? own = null, bool afresh = false)
    {
        foreach (var (list, added) in own ?? lines)
        {
            var path = Path.Combine(folder, list);
            var all = !afresh && File.Exists(path) ? JsonNode.Parse(File.ReadAllText(path))!.AsObject() : [];
            foreach (var (key, value) in added) all[key] = value?.DeepClone();
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, all.ToJsonString());
        }
    }
}

// Everything items are made from besides the game: what all the scenarios together ask of the shared ones.
sealed class Recipe
{
    // UNVERIFIED as a fit for every arena: wide enough for the ultimates' floors, small enough to
    // leave most of the surrounding scenery out.
    public const float ArenaRadius = 130f;

    public sealed record Npc(SortedSet<uint> Actions, SortedSet<uint> Timelines);

    public List<uint> Actions { get; set; } = [];
    public List<uint> Timelines { get; set; } = [];
    public List<uint> EObjs { get; set; } = [];
    public SortedDictionary<uint, Npc> Bnpcs { get; set; } = [];
    public SortedDictionary<uint, List<float[]>> Arenas { get; set; } = [];
    public List<Human.Preset> Party { get; set; } = [];
    // Rows of what is said in the fights, and of the names of who says it.
    public SortedSet<uint> Talks { get; set; } = [];
    public SortedSet<uint> Yells { get; set; } = [];
    public SortedSet<uint> Speakers { get; set; } = [];
    public SortedSet<string> Absent { get; set; } = [];
}

// Reads a FluffySim.Dump output, makes what its scenarios need, and writes needs.json beside the dump: the
// recipe, and for each scenario the items it needs with their sizes and fingerprints. The page ships that list and
// compares it with what a browser holds.
static class FromDump
{
    private sealed record Scenario(string Id, string Duty, string Phase, string Name, bool Native, SortedSet<string> Roots);

    public static void Run(GameData game, Options opts)
    {
        var dir = opts.Positional[0];
        var recipe = new Recipe();
        var scenarios = Read(game, dir, recipe);
        var wanted = scenarios.Where(s => opts.Filter is not { } f || s.Id.Contains(f, StringComparison.OrdinalIgnoreCase)).ToList();
        Console.WriteLine($"dump: {wanted.Count} of {scenarios.Count} scenarios, {recipe.Arenas.Count} arenas, {recipe.Bnpcs.Count} battle NPCs");

        var made = new Dictionary<string, (long Size, string Print, SortedSet<string> Uses, bool Any)>();
        var lists = new SortedDictionary<string, SortedDictionary<string, JsonNode?>>();
        var queue = new Queue<string>(Items.Common.Concat(wanted.SelectMany(s => s.Roots)));
        var staging = opts.With("");
        staging.Out = Path.Combine(opts.Out, ".making");
        var took = new SortedDictionary<string, double>();
        while (queue.TryDequeue(out var item))
        {
            if (made.ContainsKey(item)) continue;
            if (Directory.Exists(staging.Out)) Directory.Delete(staging.Out, true);
            Directory.CreateDirectory(staging.Out);
            var watch = Stopwatch.StartNew();
            var result = Items.Make(game, staging, recipe, item);
            var kind = item.Contains("/") && !item.EndsWith("x") && !item.EndsWith(".scd") ? item.Split('/')[0] : Path.GetExtension(item) is { Length: > 0 } e ? e : item;
            took[kind] = took.GetValueOrDefault(kind) + watch.Elapsed.TotalSeconds;
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var size = 0L;
            var files = Directory.GetFiles(staging.Out, "*", SearchOption.AllDirectories).Order(StringComparer.Ordinal).ToList();
            foreach (var file in files)
            {
                var at = Path.GetRelativePath(staging.Out, file).Replace('\\', '/');
                var bytes = File.ReadAllBytes(file);
                hash.AppendData(Encoding.UTF8.GetBytes(at));
                hash.AppendData(bytes);
                size += bytes.Length;
                Directory.CreateDirectory(Path.GetDirectoryName(Path.Combine(opts.Out, at))!);
                File.Move(file, Path.Combine(opts.Out, at), true);
            }
            foreach (var (list, own) in result.Lines)
                foreach (var (key, value) in own)
                {
                    hash.AppendData(Encoding.UTF8.GetBytes($"{list} {key} {value?.ToJsonString()}"));
                    (lists.TryGetValue(list, out var l) ? l : lists[list] = [])[key] = value?.DeepClone();
                }
            made[item] = (size, Convert.ToHexStringLower(hash.GetHashAndReset())[..8], result.Uses, files.Count > 0 || result.Lines.Count > 0);
            foreach (var next in result.Uses) queue.Enqueue(next);
        }
        Directory.Delete(staging.Out, true);
        // A part of the scenarios leaves the others' lines alone.
        Items.Keep(opts.Out, lists, afresh: opts.Filter is null);
        foreach (var (kind, seconds) in took) Console.WriteLine($"took {kind}: {seconds:F1} s");

        // An item the reference game gives nothing for is asked of nobody.
        var order = made.Where(m => m.Value.Any).Select(m => m.Key).Order(StringComparer.Ordinal).ToList();
        foreach (var s in wanted)
            if (s.Roots.Where(r => !made[r].Any).ToList() is { Count: > 0 } none) Console.WriteLine($"nothing in the game for {s.Id}: {string.Join(", ", none)}");
        var number = order.Select((id, i) => (id, i)).ToDictionary(x => x.id, x => x.i);
        int[] Needs(IEnumerable<string> roots)
        {
            var seen = new HashSet<string>();
            var open = new Stack<string>(roots);
            while (open.TryPop(out var id)) if (seen.Add(id)) foreach (var next in made[id].Uses) open.Push(next);
            return [.. seen.Where(number.ContainsKey).Select(id => number[id]).Order()];
        }
        var common = Needs(Items.Common);
        var needs = new
        {
            source = Source(), code = Code(recipe), game = Version(opts.Game), recipe,
            items = order.Select(id => new object[] { id, made[id].Size, made[id].Print }),
            common,
            scenarios = wanted.Select(s => new { id = s.Id, duty = s.Duty, phase = s.Phase, name = s.Name, native = s.Native, items = Needs(s.Roots).Except(common) }),
        };
        var target = Path.Combine(dir, "..", opts.Filter is null ? "needs.json" : "needs-part.json");
        File.WriteAllText(target, JsonSerializer.Serialize(needs, Json));
        Console.WriteLine($"needs: {order.Count} items, {made.Values.Sum(m => m.Size) / 1024 / 1024} MiB → {Path.GetFullPath(target)}");
    }

    public static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    // Changes with the extractor's code or the recipe, never with the game: tells a game patch from an update.
    private static string Code(Recipe recipe) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Source() + JsonSerializer.Serialize(recipe, Json))))[..8];

    // Of the extractor's own source files, which the build carries along. web/ship.mjs works out the same.
    private static string Source()
    {
        var assembly = typeof(FromDump).Assembly;
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        foreach (var name in assembly.GetManifestResourceNames().Where(n => n.EndsWith(".cs")).Order(StringComparer.Ordinal))
        {
            using var text = new MemoryStream();
            assembly.GetManifestResourceStream(name)!.CopyTo(text);
            hash.AppendData(text.ToArray());
        }
        return Convert.ToHexStringLower(hash.GetHashAndReset())[..8];
    }

    // The newest of the version files of the game and its expansions.
    public static string Version(string sqpack)
        => Directory.GetFiles(sqpack, "*.ver", SearchOption.AllDirectories).Append(Path.Combine(sqpack, "..", "ffxivgame.ver")).Where(File.Exists)
            .Select(f => File.ReadAllText(f).Trim()).Max(StringComparer.Ordinal) ?? "";

    public static Recipe RecipeOf(GameData game, string dir)
    {
        var recipe = new Recipe();
        Read(game, dir, recipe);
        return recipe;
    }

    private static List<Scenario> Read(GameData game, string dir, Recipe recipe)
    {
        using var index = JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "index.json")));
        var actions = new SortedSet<uint>(Human.Buttons);
        var timelines = new SortedSet<uint>();
        var eobjs = new SortedSet<uint>();
        var scenarios = new List<Scenario>();
        var warps = Tmb.Warps(game);
        foreach (var entry in index.RootElement.GetProperty("scenarios").EnumerateArray())
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, entry.GetProperty("file").GetString()!)));
            var assets = doc.RootElement.GetProperty("assets");
            var roots = new SortedSet<string>();
            var skeletons = new HashSet<string>();
            uint[] played = [.. Ids(assets, "actionTimeline"), .. Ids(assets, "bnpcState").Any(warps.Contains) ? [Tmb.WarpOut] : Array.Empty<uint>()];
            foreach (var id in Ids(assets, "bnpcBase").Concat(Ids(assets, "transformation").Select(t => Bnpc.Form + t)))
            {
                var npc = recipe.Bnpcs.TryGetValue(id, out var known) ? known : recipe.Bnpcs[id] = new([], []);
                npc.Actions.UnionWith(Ids(assets, "action"));
                npc.Timelines.UnionWith(played);
                if (Bnpc.SkeletonOf(game, id) is { } skeleton) skeletons.Add(skeleton);
                roots.Add($"bnpc/{id}");
            }
            foreach (var id in Ids(assets, "classJob")) roots.Add($"humans/{id}");
            foreach (var id in Ids(assets, "bgm")) roots.Add($"bgm/{id}");
            if (assets.TryGetProperty("vfx", out var paths)) roots.UnionWith(paths.EnumerateArray().Select(p => Vfx.Named(game, p.GetString()!)));
            var bars = Ids(assets, "limitBreak").ToArray();
            var limits = LimitBreaks.At(game, bars);
            // A fight grows by about 25 MB at most: a third bar's limit breaks alone are more, and a second's leave room for what helps the party.
            var buttons = bars.Contains(3u) ? [] : FluffySim.Web.Host.HotbarActions.At(Level(game, assets), id => game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!.GetRow(id).ClassJobLevel)
                .Where(b => b.Shared || bars.Length == 0).ToArray();
            roots.UnionWith(limits.Select(id => $"limit/{id}"));
            roots.UnionWith(Vfx.Resolve(game, Ids(assets, "tether"), Ids(assets, "lockon"), Ids(assets, "groundVfx"), Ids(assets, "status").Concat(LimitBreaks.Statuses(bars)).Concat(buttons.Select(b => b.Status).Where(s => s != 0)), Ids(assets, "action").Concat(Shown).Concat(buttons.Select(b => b.Id)).Concat(limits)));
            roots.UnionWith(StatusLoops.Effects(game, Ids(assets, "statusLoop")));
            roots.UnionWith(EObjs.Effects(game, Ids(assets, "eobj")));
            roots.UnionWith(Ids(assets, "eobj").Where(id => EObjs.HasModels(game, id)).Select(id => $"eobj/{id}"));
            roots.UnionWith(Tmb.Starts(game, Ids(assets, "action").Concat(Shown).Concat(buttons.Select(b => b.Id)).Concat(limits), played, skeletons));
            actions.UnionWith(Ids(assets, "action"));
            actions.UnionWith(limits);
            timelines.UnionWith(played);
            eobjs.UnionWith(Ids(assets, "eobj"));
            recipe.Talks.UnionWith(Ids(assets, "battleTalk"));
            recipe.Yells.UnionWith(Ids(assets, "npcYell"));
            recipe.Speakers.UnionWith(Ids(assets, "bnpcName"));
            var origin = doc.RootElement.GetProperty("runs").EnumerateArray().Select(r => r.GetProperty("origin")).FirstOrDefault(o => o.GetArrayLength() == 3);
            if (origin.ValueKind == JsonValueKind.Undefined) Console.WriteLine($"{entry.GetProperty("id")}: no run started, so no arena");
            else foreach (var t in Ids(assets, "territory"))
            {
                var centers = recipe.Arenas.TryGetValue(t, out var c) ? c : recipe.Arenas[t] = [];
                float[] center = [origin[0].GetSingle(), origin[2].GetSingle()];
                if (!centers.Any(o => o.SequenceEqual(center))) centers.Add(center);
                roots.Add($"territory/{t}");
            }
            roots.RemoveWhere(r => r.Contains('.') && !(r.EndsWith(".avfx") || r.EndsWith(".scd")));
            recipe.Absent.UnionWith(roots.Where(r => r.EndsWith(".avfx") && !game.FileExists(r)));
            string Text(string name) => entry.GetProperty(name).GetString()!;
            scenarios.Add(new(Text("id"), Text("duty"), Text("phase"), Text("name"), entry.GetProperty("native").GetBoolean(), roots));
        }
        recipe.Actions = [.. actions];
        recipe.Timelines = [.. timelines];
        recipe.EObjs = [.. eobjs];
        if (index.RootElement.TryGetProperty("party", out var party)) recipe.Party = [.. party.EnumerateArray().Select(p => p.Deserialize<Human.Preset>()!)];
        return scenarios;
    }

    // Buttons shown in every fight: arm's length, surecast, rampart and each tank's strongest mitigation.
    private static readonly uint[] Shown = [7548, 7559, 7531, 36920, 36923, 36927, 36935];

    private static int Level(GameData game, JsonElement assets)
        => Ids(assets, "territory").Select(t => (int?)game.GetExcelSheet<Lumina.Excel.Sheets.TerritoryType>()!.GetRowOrDefault(t)?.ContentFinderCondition.ValueNullable?.ClassJobLevelSync).Where(l => l > 0).Min() ?? 100;

    private static IEnumerable<uint> Ids(JsonElement assets, string kind)
        => assets.TryGetProperty(kind, out var list) ? list.EnumerateArray().Select(e => e.GetUInt32()) : [];
}
