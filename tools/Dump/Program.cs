using System.Collections;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using AnoMech;
using AnoMech.Core.Game;
using AnoMech.Core.Game.Party;
using AnoMech.Core.Native.Interfaces;
using AnoMech.Multiplayer;
using AnoMech.Scenarios;
using AnoMech.Core.SimObjects;
using AnoMech.Tests;
using FluffySim.Web.Host;

namespace FluffySim.Dump;

// Runs every catalog scenario headless with bots in every seat and writes what the game client
// would have been told to show: the multiplayer packet stream, and the ids and paths in it that
// the extractor resolves to game files.
//
//   dump [--out dir] [--filter text] [--packets] [--seed n] [--seeds how many] [--add] [--slip] [--limit seconds] [--fps n]
//
// --slip, with --add, has the player stop at a random moment of the known run, for what only a mistake shows.
public static class Program
{
    // The longest step the page takes (SimHost.LongestStep).
    private static float Step = 1f / 60f;

    public static int Main(string[] args)
    {
        var outDir = Arg(args, "--out") ?? "dump";
        var filter = Arg(args, "--filter");
        var withPackets = args.Contains("--packets");
        var seed = int.Parse(Arg(args, "--seed") ?? "7");
        var seeds = int.Parse(Arg(args, "--seeds") ?? "1");
        var limit = float.Parse(Arg(args, "--limit") ?? "900");
        Step = 1f / float.Parse(Arg(args, "--fps") ?? "60");
        Directory.CreateDirectory(outDir);

        WebServices.Install();
        var fake = FakeGame.Install();
        Natives.Waymarks = new WebWaymarks();
        var bgm = new RecordingBgm(Natives.Bgm);
        Natives.Bgm = bgm;
        var recorder = PacketRecorder.Install();
        AnoMech.Tests.DalamudServices.Install(nameof(Plugin.Config), new Configuration());
        var game = new Game();
        AnoMech.Tests.DalamudServices.Install(nameof(Plugin.Game), game);

        if (args.Contains("--settings")) return SettingsCheck.Run(game, filter, args.Contains("--list"));

        var index = new JsonArray();
        var total = new Assets();
        // In the order of the plugin's own list, like the page's menu.
        var catalog = game.Catalog;
        foreach (var (duty, scenario) in catalog.SidebarSections.SelectMany(s => s.Duties).SelectMany(d => d.Zones.SelectMany(catalog.PhasesOf).SelectMany(catalog.ScenariosOf).Select(s => (d.Title, s))))
        {
            var id = scenario.FullName();
            if (filter is not null && !id.Contains(filter, StringComparison.OrdinalIgnoreCase)
                && !scenario.DisplayName().Contains(filter, StringComparison.OrdinalIgnoreCase)) continue;

            var assets = new Assets();
            assets.Add("territory", scenario.Phase.Zone.TerritoryId);
            if (scenario.Phase.Weather is { } weather) assets.Add("weather", weather);
            if (scenario.Phase.Bgm != 0) assets.Add("bgm", scenario.Phase.Bgm);
            var runs = new JsonArray();
            // --add keeps what an earlier dump of other seeds found, and its account of the runs.
            var path = Path.Combine(outDir, FileName(id) + ".json");
            var earlier = args.Contains("--add") && File.Exists(path) ? JsonNode.Parse(File.ReadAllText(path)) : null;
            foreach (var (kind, values) in earlier?["assets"]?.AsObject() ?? []) foreach (var v in values!.AsArray()) assets.Add(kind, v!.ToString());
            JsonArray? packets = null;
            // When the autopilot lets go of the player's seat.
            float Until(int strat, int seed) => args.Contains("--slip") && earlier?["runs"]?[strat]?["duration"]?.GetValue<float>() is { } length
                ? new Random(seed).NextSingle() * length : float.MaxValue;
            for (var strat = 0; strat < Math.Max(1, scenario.AiStrats.Count); ++strat)
            {
                var name = strat < scenario.AiStrats.Count ? scenario.AiStrats[strat].Name : "";
                var recorded = withPackets && strat == 0 ? new JsonArray() : null;
                var run = Run(game, fake, recorder, bgm, scenario, strat, seed, limit, Until(strat, seed), assets, recorded);
                run["strat"] = name;
                // Only for what they show: another seed may deal out other mechanics, with effects of their own.
                for (var more = 1; more < seeds; ++more) Failed(Run(game, fake, recorder, bgm, scenario, strat, seed + more, limit, Until(strat, seed + more), assets, null), seed + more);
                Failed(run, seed);
                void Failed(JsonObject one, int with)
                {
                    if (one["outcome"]!.GetValue<string>() == nameof(SessionStatus.Succeeded) && one["deaths"]!.AsArray().Count == 0) return;
                    Console.WriteLine($"FAILED {id} [{name}] seed {with} as {(PartyRole)(with % 8)}: {one["outcome"]} at {one["duration"]}s, {one["deaths"]!.ToJsonString()}");
                }
                runs.Add(run);
                packets ??= recorded;
                Console.WriteLine($"{id} [{name}]: {run["outcome"]} at {run["duration"]}s");
            }

            if (earlier?["runs"] is { } known) runs = known.DeepClone().AsArray();
            var doc = new JsonObject
            {
                ["id"] = id,
                ["name"] = scenario.DisplayName(),
                ["phase"] = scenario.Phase.Name,
                ["zone"] = scenario.Phase.Zone.Name,
                ["seed"] = earlier?["seed"]?.GetValue<int>() ?? seed,
                ["runs"] = runs,
                ["assets"] = assets.ToJson(),
            };
            if (packets is not null) doc["packets"] = packets;
            File.WriteAllText(path, doc.ToJsonString(new JsonSerializerOptions { WriteIndented = !withPackets }));
            index.Add(new JsonObject { ["id"] = id, ["name"] = scenario.DisplayName(), ["file"] = FileName(id) + ".json", ["duty"] = duty, ["phase"] = scenario.Phase.Name, ["native"] = scenario.Phase.Zone.IsFluffySimNative, ["runs"] = runs.DeepClone() });
            total.Merge(assets);
        }

        // The bots' looks and gear, so the extractor dresses each job as the plugin does.
        var party = new JsonArray([.. PartyPresets.Standard.Select(p => (JsonNode)JsonSerializer.SerializeToNode(p)!)]);
        File.WriteAllText(Path.Combine(outDir, "index.json"), new JsonObject { ["scenarios"] = index, ["assets"] = total.ToJson(), ["party"] = party }
            .ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        Console.WriteLine($"wrote {index.Count} scenarios to {Path.GetFullPath(outDir)}");
        return 0;
    }

    private static JsonObject Run(Game game, FakeGame fake, PacketRecorder recorder, RecordingBgm bgm, IScenario scenario, int strat,
        int seed, float limit, float autopilotUntil, Assets assets, JsonArray? packets)
    {
        // What the player's own seat does goes to the game client and not into the packets, so the seat changes with
        // the seed: eight in a row hear every seat act.
        var playerRole = (PartyRole)(seed % 8);
        DebugBotControl.Enabled = true;
        if (game.Status >= SessionStatus.InZone) game.Leave();
        recorder.Recording = false;
        recorder.Drain();
        fake.Vfx.StaticSpawns.Clear();
        bgm.Tracks.Clear();

        fake.BattleCharas.Player.ClassJob = PartyPresets.Standard[(int)playerRole].ClassJob;
        fake.BattleCharas.Player.Health = fake.BattleCharas.Player.MaxHealth;
        game.ZoneIn(scenario.Phase.Zone, SessionMode.Local);
        fake.Frame(0, game.Tick);
        recorder.Drain();
        recorder.Recording = true;
        var deaths = new List<string>();
        void Died(PartyRole role, string cause, uint? _, ushort? __) => deaths.Add($"{role}: {cause}");
        game.PartyMemberKilled += Died;
        try
        {
            game.StartScenario(new RunScenarioParams(scenario, new LocalPartyProvider { RoleOverride = playerRole }, strat, 0, seed),
                refusal => { if (refusal is null) recorder.TagSeats(game.World.Party); });
            fake.Frame(Step, game.Tick);
            Collect(recorder, game.World.Events.Elapsed, assets, packets);
            while (game.Status is SessionStatus.Running or SessionStatus.RunningWithMistake or SessionStatus.Failed
                   && game.World.Events.Elapsed < limit)
            {
                DebugBotControl.Enabled = game.World.Events.Elapsed < autopilotUntil;
                fake.Frame(Step, game.Tick);
                Collect(recorder, game.World.Events.Elapsed, assets, packets);
                if (game.World.Party.LimitBreak.FilledBars is > 0 and var bars) assets.Add("limitBreak", bars);
                foreach (var character in AttachedVfx.Characters(game.World))
                foreach (var path in AttachedVfx.Of(character).Concat(AttachedVfx.Loose(character, fake.BattleCharas))) assets.Add("vfx", path);
            }
            foreach (var spawn in fake.Vfx.StaticSpawns) assets.Add("vfx", spawn.Path);
            for (var slot = -1; slot < 100; ++slot)
                if (fake.BattleCharas.ActorAt(slot) is { ClassJob: not 0 } chara && game.World.Party.FilledSlots().Any(m => m.member.EntityId == chara.EntityId))
                    assets.Add("classJob", chara.ClassJob);
        }
        catch (Exception e)
        {
            deaths.Add("threw: " + e.GetBaseException().Message);
        }
        finally
        {
            game.PartyMemberKilled -= Died;
        }
        foreach (var track in bgm.Tracks) assets.Add("bgm", track);
        return new JsonObject
        {
            ["outcome"] = game.Status.ToString(),
            ["duration"] = MathF.Round(game.World.Events.Elapsed, 2),
            ["origin"] = new JsonArray(game.World.ScenarioOrigin.X, game.World.ScenarioOrigin.Y, game.World.ScenarioOrigin.Z),
            ["deaths"] = new JsonArray(deaths.Select(d => (JsonNode)d).ToArray()),
        };
    }

    private static void Collect(PacketRecorder recorder, float time, Assets assets, JsonArray? packets)
    {
        if (!recorder.HasPending) return;
        var drained = recorder.Drain();
        foreach (var packet in drained) Harvest(packet, assets);
        if (packets is null) return;
        var nodes = JsonSerializer.SerializeToNode(drained)!.AsArray();
        foreach (var node in nodes)
        {
            var o = node!.AsObject();
            o.Insert(0, "t", MathF.Round(time, 3));
            packets.Add(o.DeepClone());
        }
    }

    // ActorControl args by category, as AnoMech.Core.Game.ActorControl sends them.
    private static void Harvest(GamePacket packet, Assets assets)
    {
        switch (packet)
        {
            case ControlPacket { Category: 0x22 } c: assets.Add("lockon", c.Args[0]); break;
            case ControlPacket { Category: 0x23 } c: assets.Add("tether", c.Args[1]); break;
            case ControlPacket { Category: 0x46 } c: assets.Add("voiceLine", c.Args[0]); break;
            case ControlPacket { Category: 0xB7 } c: assets.Add("groundVfx", c.Args[0]); break;
            case ControlPacket { Category: 0x197 } c: assets.Add("actionTimeline", c.Args[0]); break;
            case ControlPacket { Category: 0x5FB } c: assets.Add("bnpcState", c.Args[0]); break;
            case ControlTargetPacket { Category: 0x1F6 } c: assets.Add("partySign", c.Args[0]); break;
            case MapEffectPacket m: assets.Add("mapEffect", $"{m.Index}:{m.PacketFlags:X8}"); break;
            case SpawnStaticVfxPacket v: assets.Add("vfx", v.Path); break;
        }
        Walk(packet, assets, 0);
    }

    private static readonly Dictionary<string, string> IdProperties = new()
    {
        ["ActionId"] = "action",
        ["BNpcBaseId"] = "bnpcBase",
        ["ModelCharaId"] = "modelChara",
        ["EObjId"] = "eobj",
        ["StatusId"] = "status",
        ["LayoutId"] = "layout",
        ["TextId"] = "battleTalk",
        ["SpeakerNameId"] = "bnpcName",
        ["NameId"] = "bnpcName",
        ["YellId"] = "npcYell",
        ["WeatherId"] = "weather",
        ["GimmickId"] = "gimmick",
    };

    private static void Walk(object? value, Assets assets, int depth)
    {
        if (value is null || depth > 4) return;
        var type = value.GetType();
        if (type.IsPrimitive || value is string || type.IsEnum) return;
        if (value is IEnumerable list)
        {
            foreach (var item in list) Walk(item, assets, depth + 1);
            return;
        }
        // What a transfiguration status turns its holder into.
        if (type.GetProperty("StatusId") is { } status && (type.GetProperty("StatusParam") ?? type.GetProperty("Param")) is { } param
            && Natives.Data.Status(Convert.ToUInt16(status.GetValue(value))) is { Transfiguration: true } && Convert.ToUInt32(param.GetValue(value)) is var form and not 0)
            assets.Add("transformation", form);
        if (type.GetProperty("StatusId") is { } looping && (type.GetProperty("StatusParam") ?? type.GetProperty("Param")) is { } row
            && Natives.Data.Status(Convert.ToUInt16(looping.GetValue(value))) is { ParamEffect: AttachedVfx.LoopByParam } && Convert.ToUInt32(row.GetValue(value)) is var loop and not 0)
            assets.Add("statusLoop", loop);
        foreach (var p in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (p.GetIndexParameters().Length > 0) continue;
            var v = p.GetValue(value);
            if (IdProperties.TryGetValue(p.Name, out var kind))
            {
                if (v is not null && Convert.ToUInt64(v) is var n and not 0) assets.Add(kind, n);
            }
            else if (v is not null && !p.PropertyType.IsPrimitive && p.PropertyType != typeof(string)) Walk(v, assets, depth + 1);
        }
    }

    private static string? Arg(string[] args, string name)
    {
        var i = Array.IndexOf(args, name);
        return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
    }

    private static string FileName(string id) => string.Concat(id.Select(c => char.IsLetterOrDigit(c) ? c : '_'));
}

internal sealed class Assets
{
    private readonly SortedDictionary<string, SortedSet<string>> sets = new();

    public void Add(string kind, object value)
    {
        if (!sets.TryGetValue(kind, out var set)) sets[kind] = set = new SortedSet<string>(Comparer<string>.Create(Compare));
        set.Add(Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture)!);
    }

    public void Merge(Assets other)
    {
        foreach (var (kind, set) in other.sets)
        foreach (var v in set) Add(kind, v);
    }

    public JsonObject ToJson()
    {
        var o = new JsonObject();
        foreach (var (kind, set) in sets)
            o[kind] = new JsonArray(set.Select(v => ulong.TryParse(v, out var n) ? JsonValue.Create(n) : (JsonNode)JsonValue.Create(v)!).ToArray());
        return o;
    }

    private static int Compare(string a, string b)
        => ulong.TryParse(a, out var x) && ulong.TryParse(b, out var y) ? x.CompareTo(y) : string.CompareOrdinal(a, b);
}

internal sealed class RecordingBgm(IBgm inner) : IBgm
{
    public HashSet<ushort> Tracks { get; } = [];
    public void Play(ushort bgmId, float secondsIn = 0f) { Tracks.Add(bgmId); inner.Play(bgmId, secondsIn); }
    public void Switch(ushort bgmId) { Tracks.Add(bgmId); inner.Switch(bgmId); }
    public void Sync(float secondsIn) => inner.Sync(secondsIn);
    public void Silence() => inner.Silence();
    public void Reset() => inner.Reset();
    public void Pause() => inner.Pause();
    public void Resume() => inner.Resume();
    public void Tick(float deltaSeconds) => inner.Tick(deltaSeconds);
    public void LogPosition(string label) => inner.LogPosition(label);
    public void Dispose() => inner.Dispose();
}
