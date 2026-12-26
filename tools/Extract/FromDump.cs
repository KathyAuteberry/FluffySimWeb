using System.Numerics;
using System.Text.Json;
using Lumina;

// Extracts what a FluffySim.Dump output names: each scenario's arena, battle NPCs, party jobs and
// status icons. --filter limits it to scenarios whose id contains the text.
static class FromDump
{
    // UNVERIFIED as a fit for every arena: wide enough for the ultimates' floors, small enough to
    // leave most of the surrounding scenery out.
    private const float ArenaRadius = 130f;

    public static void Run(GameData game, Options opts)
    {
        var dir = opts.Positional[0];
        using var index = JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "index.json")));
        var bnpcs = new SortedSet<uint>();
        var jobs = new SortedSet<uint>();
        var actions = new SortedSet<uint>();
        var actionsOf = new Dictionary<uint, SortedSet<uint>>();
        var timelinesOf = new Dictionary<uint, SortedSet<uint>>();
        var timelines = new SortedSet<uint>();
        var music = new SortedSet<uint>();
        var effects = new SortedSet<string>(Vfx.Waymarks);
        var eobjs = new SortedSet<uint>();
        var arenas = new SortedDictionary<uint, HashSet<Vector2>>();
        foreach (var entry in index.RootElement.GetProperty("scenarios").EnumerateArray())
        {
            if (opts.Filter is { } f && !entry.GetProperty("id").GetString()!.Contains(f, StringComparison.OrdinalIgnoreCase)) continue;
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, entry.GetProperty("file").GetString()!)));
            var assets = doc.RootElement.GetProperty("assets");
            foreach (var id in Ids(assets, "bnpcBase").Concat(Ids(assets, "transformation").Select(t => Bnpc.Form + t)))
            {
                bnpcs.Add(id);
                (actionsOf.TryGetValue(id, out var own) ? own : actionsOf[id] = []).UnionWith(Ids(assets, "action"));
                (timelinesOf.TryGetValue(id, out var played) ? played : timelinesOf[id] = []).UnionWith(Ids(assets, "actionTimeline"));
            }
            foreach (var id in Ids(assets, "classJob")) jobs.Add(id);
            foreach (var id in Ids(assets, "action")) actions.Add(id);
            foreach (var id in Ids(assets, "actionTimeline")) timelines.Add(id);
            foreach (var id in Ids(assets, "bgm")) music.Add(id);
            foreach (var id in Ids(assets, "eobj")) eobjs.Add(id);
            if (assets.TryGetProperty("vfx", out var paths)) foreach (var p in paths.EnumerateArray()) effects.Add(p.GetString()!);
            foreach (var p in Vfx.Resolve(game, Ids(assets, "tether"), Ids(assets, "lockon"), Ids(assets, "groundVfx"), Ids(assets, "status"), Ids(assets, "action"))) effects.Add(p);
            var origin = doc.RootElement.GetProperty("runs").EnumerateArray().Select(r => r.GetProperty("origin")).FirstOrDefault(o => o.GetArrayLength() == 3);
            if (origin.ValueKind == JsonValueKind.Undefined) { Console.WriteLine($"{entry.GetProperty("id")}: no run started, so no arena"); continue; }
            foreach (var t in Ids(assets, "territory"))
                (arenas.TryGetValue(t, out var centers) ? centers : arenas[t] = []).Add(new(origin[0].GetSingle(), origin[2].GetSingle()));
        }
        Console.WriteLine($"dump: {arenas.Count} arenas, {bnpcs.Count} battle NPCs, {jobs.Count} jobs");

        Sheets.Run(game, opts.Out);
        Icons.Run(game, opts);
        foreach (var (territory, centers) in arenas)
            foreach (var path in Arena.Run(game, opts.With(territory.ToString(), centers: [.. centers], radius: ArenaRadius)))
                effects.Add(path);
        opts.Actions = [.. actions];
        actions.UnionWith(Human.Buttons);
        opts.ActionsOf = actionsOf;
        opts.TimelinesOf = timelinesOf;
        if (bnpcs.Count > 0) foreach (var p in Bnpc.Run(game, opts.With(string.Join(',', bnpcs)))) effects.Add(p);
        if (music.Count > 0) Music.Run(game, opts, music);
        var presets = index.RootElement.TryGetProperty("party", out var party)
            ? party.EnumerateArray().Select(p => p.Deserialize<Human.Preset>()!).ToDictionary(p => (uint)p.ClassJob)
            : [];
        if (jobs.Count > 0) Human.Run(game, opts.With(string.Join(',', jobs)), presets);
        foreach (var p in EObjs.Run(game, opts, eobjs)) effects.Add(p);
        foreach (var p in Tmb.Run(game, opts, actions, timelines, bnpcs.Select(b => Bnpc.SkeletonOf(game, b)).OfType<string>().Distinct())) effects.Add(p);
        Vfx.Run(game, opts.With(string.Join(',', effects)));
        Sounds.Run(game, opts);
    }

    private static IEnumerable<uint> Ids(JsonElement assets, string kind)
        => assets.TryGetProperty(kind, out var list) ? list.EnumerateArray().Select(e => e.GetUInt32()) : [];
}
