using System.Numerics;
using System.Reflection;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using AnoMech;
using AnoMech.Core.Game;
using AnoMech.Core.Game.Party;
using AnoMech.Core.Native.Interfaces;
using AnoMech.Core.SimObjects;
using AnoMech.Core.UserActions;
using AnoMech.Scenarios;
using AnoMech.Tests;

namespace FluffySim.Web.Host;

// The JavaScript-facing entry points: the page boots the sim once, starts runs, and calls Frame
// every animation frame with the player's movement input, getting back what to draw.
public static partial class SimHost
{
    private static FakeGame? fake;
    private static Game? game;
    private static IScenario? scenario;
    private static readonly List<string> events = [];
    // What the player used since the last snapshot, which the sim resolves without a packet.
    private static readonly List<(uint Actor, uint Action, uint Target, Vector3? Spot, uint[] Struck)> acted = [];
    private static readonly Dictionary<uint, (int Casts, int Effects, float Full)> castClock = new();
    private static readonly Dictionary<(uint Entity, ushort Status, uint Source), (float Remaining, float SeenAt)> statusClock = new();
    private static readonly Dictionary<FakeVfxHandle, float> vfxBorn = new();
    private static float clock;
    private static FakeLayoutFunctions? layout;
    private static FakeBgm? bgm;
    private static readonly WebWaymarks waymarks = new();
    // The host side of FluffySim multiplayer: every Natives call the sim makes, as the packets a
    // peer would receive. The page reads them for what the fakes keep no state for (tether
    // targets, lockons, battle talk), and they are the wire a web peer will consume.
    private static AnoMech.Multiplayer.PacketRecorder? recorder;
    private static AnoMech.Multiplayer.MultiplayerManager? multiplayer;
    private static SpawnLog? spawns;
    private static SeatLog? seats;
    // A stay ended or began since the last snapshot: what the page knows of an earlier one is out of date.
    private static bool newStay;

    [JSExport]
    public static void AddSheet(string name, string csv)
    {
        var dir = Path.Combine(AppContext.BaseDirectory, "datamining");
        Directory.CreateDirectory(dir);
        // A sheet of row ids alone (Weather) has no commas, and the reader finds a row's id by the comma after it.
        if (!csv.AsSpan(0, Math.Max(0, csv.IndexOf('\n'))).Contains(',')) csv = csv.Replace("\r", "").Replace("\n", ",\n");
        File.WriteAllText(Path.Combine(dir, name + ".csv"), csv);
        if (name == "Action") ReadRanges(csv);
    }

    [JSExport]
    public static void Boot()
    {
        WebServices.Install();
        fake = FakeGame.Install();
        layout = (FakeLayoutFunctions)Natives.Layout;
        bgm = (FakeBgm)Natives.Bgm;
        Natives.Waymarks = waymarks;
        Natives.Data = CachedGameData.Wrap(Natives.Data);
        Natives.BattleCharas = spawns = new SpawnLog(Natives.BattleCharas);
        recorder = AnoMech.Multiplayer.PacketRecorder.Install();
        Natives.BattleCharas = seats = new SeatLog(recorder, Natives.BattleCharas);
        DalamudServices.Install(nameof(Plugin.Config), new Configuration());
        var release = typeof(SimHost).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion;
        multiplayer = new AnoMech.Multiplayer.MultiplayerManager
        {
            RelayFactory = secret => new WebRelay(secret),
            Build = new AnoMech.Multiplayer.PeerBuildInfo(release, "unknown", Web: true),
        };
        // Its default build looks for the plugin's DLL and warns that there is none.
        ConsoleLog.Pending.Clear();
        DalamudServices.Install(nameof(Plugin.Multiplayer), multiplayer);
        game = new Game();
        // On, as the plugin has it: a player's own mitigation counts (Mitigation.Required).
        fake.UserActions.Enabled = true;
        DalamudServices.Install(nameof(Plugin.Game), game);
        game.PartyMemberKilled += (role, cause, _, _) => events.Add($"{role} died: {cause}");
        // Before the next stay, which can begin in the same tick.
        game.InstanceExited += () =>
        {
            recorder.Recording = false;
            recorder.Drain();
            newStay = true;
        };
        game.MechanicFailed += reason => events.Add($"Mechanic failed: {reason}");
    }

    // Every scenario and its strats in the plugin's own sidebar order: duties newest first, then each duty's
    // phases and scenarios. The page's menu offers those marked native.
    [JSExport]
    public static string Catalog()
    {
        var catalog = game!.Catalog;
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream))
        {
            w.WriteStartArray();
            foreach (var duty in catalog.SidebarSections.SelectMany(section => section.Duties))
            foreach (var zone in duty.Zones)
            foreach (var phase in catalog.PhasesOf(zone))
            foreach (var s in catalog.ScenariosOf(phase))
            {
                w.WriteStartObject();
                w.WriteString("id", s.FullName());
                w.WriteString("name", s.DisplayName());
                w.WriteString("duty", duty.Title);
                w.WriteBoolean("native", zone.IsFluffySimNative);
                w.WriteBoolean("learn", s.SupportsLearnMode);
                w.WriteString("phase", s.Phase.Name);
                w.WriteString("zone", s.Phase.Zone.Name);
                w.WriteString("type", s.GetType().FullName);
                if (!s.Party.IsFull)
                {
                    // Criterion's four seats, by their names there.
                    w.WriteStartArray("seats");
                    foreach (var seat in Enum.GetValues<PartyRole>()) w.WriteStringValue(s.Party.Has(seat) ? s.Party.Label(seat) : null);
                    w.WriteEndArray();
                }
                w.WriteStartArray("strats");
                foreach (var ai in s.AiStrats) w.WriteStringValue(ai.Name);
                w.WriteEndArray();
                // The zone's waymark layouts, and which of them each strat plays with.
                var layouts = s.Phase.Zone.WaymarkPresets.Select(p => p.Name).ToList();
                w.WriteStartArray("waymarks");
                foreach (var layout in layouts) w.WriteStringValue(layout);
                w.WriteEndArray();
                w.WriteStartArray("marks");
                foreach (var ai in s.AiStrats) w.WriteNumberValue(ai.WaymarkPreset is { } own ? layouts.IndexOf(own) : -1);
                w.WriteEndArray();
                w.WriteBoolean("alone", s.SupportsSolo);
                w.WriteEndObject();
            }
            w.WriteEndArray();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    [JSExport]
    public static string Start(string scenarioId, int strat, int seed, int role, int job, bool botControlsPlayer)
    {
        try
        {
            var chosen = game!.Catalog.Scenarios.First(s => s.FullName() == scenarioId);
            var waymark = waymarkChoice < chosen.Phase.Zone.WaymarkPresets.Count ? waymarkChoice : 0;
            if (multiplayer!.InSession)
            {
                if (!multiplayer.IsHost) return "Only the host starts the fight.";
                if (StartRefusal(chosen) is { } refusal) return refusal;
                if (game.ActiveScenario is not null) game.Reset();
                // In game the host walks out of the duty before another; its guests are told to follow.
                if (game.Zone is { } zone && zone != chosen.Phase.Zone) game.Leave();
                DebugBotControl.Enabled = botControlsPlayer;
                multiplayer.SetDebugBotControlled(botControlsPlayer);
                scenario = chosen;
                multiplayer.PublishScenarioSettings(chosen);
                multiplayer.StartScenario(new ScenarioSelection(chosen, strat, waymark, seed, null));
                return multiplayer.StartCheckFailureReason ?? "";
            }
            SettingsJson.ChooseSeat((PartyRole)role);
            if (chosen.SettingsConflicts is { Count: > 0 } conflicts) return string.Join(" ", conflicts);
            Stop();
            scenario = chosen;
            learnSent.Clear();
            fake!.BattleCharas.Player.ClassJob = JobFor(role, job);
            GiveHealth((PartyRole)role, scenario);
            DebugBotControl.Enabled = botControlsPlayer;
            // Between the zone-in and the frame's tick, which sends the arena's states once: a run that finds them
            // resting doesn't repeat them. Any sooner, the end of the stay before would switch it off again.
            game.ZoneIn(scenario.Phase.Zone, SessionMode.Local, refusal =>
            {
                recorder!.Drain();
                recorder.Recording = refusal is null;
            });
            fake.Frame(0, game.Tick);
            var solo = withoutParty && scenario.SupportsSolo;
            game.StartScenario(new RunScenarioParams(scenario, new LocalPartyProvider { RoleOverride = (PartyRole)role, Solo = solo }, solo ? null : strat, waymark, seed, Learn: learning && !solo && scenario.SupportsLearnMode),
                refusal => { if (refusal is null) seats!.Tag(game.World.Party, guest: false); });
            fake.Frame(1f / 60f, game.Tick);
            return game.Status < SessionStatus.Running ? "did not start" : "";
        }
        catch (Exception e)
        {
            Console.WriteLine(e);
            return e.ToString();
        }
    }

    // Job 0, or one the seat can't bring, is the seat's usual job.
    private static byte JobFor(int role, int job)
        => HotbarActions.JobsOfSeat[role].Contains((byte)job) ? (byte)job : PartyPresets.Standard[role].ClassJob;

    [JSExport]
    public static void Stop()
    {
        if (game is null) return;
        if (multiplayer is { InSession: true })
        {
            if (multiplayer.IsHost && game.ActiveScenario is not null) game.Reset();
            return;
        }
        if (game.Status >= SessionStatus.InZone) game.Leave();
        if (recorder is not null) { recorder.Recording = false; recorder.Drain(); }
        ResetActions();
        statusClock.Clear();
        castClock.Clear();
        vfxBorn.Clear();
        fake!.Vfx.StaticSpawns.Clear();
    }

    [JSExport]
    public static void SetPaused(bool paused) => game!.Paused = paused;

    [JSExport]
    public static void SetBotControl(bool enabled)
    {
        DebugBotControl.Enabled = enabled;
        // A guest's bot is steered by the host, who has to know; from the next run on.
        if (multiplayer is { IsHost: false }) multiplayer.SetDebugBotControlled(enabled);
    }

    // moveX/moveZ: the wished world-space direction, its length the share of run speed (backpedalling
    // is slower); facing: radians, or NaN to face the way it moves (or keep, when still).
    [JSExport]
    public static string Frame(double dt, double moveX, double moveZ, double facing)
    {
        // The sim's clock runs slower in Learn Mode's slow motion and faster in a fast-forward; the fakes scale
        // the time they are given by it (FakeGame.Frame), everything here has to be told.
        var delta = (float)Math.Clamp(dt, 0, 0.1) * fake!.ClientClock.Speed;
        clock += delta;
        try
        {
            var started = System.Diagnostics.Stopwatch.GetTimestamp();
            var steps = Math.Max(1, (int)MathF.Ceiling(delta / LongestStep - 0.01f));
            NoticeSharedFight();
            for (var n = 0; n < steps; n++) Step(delta / steps, new Vector2((float)moveX, (float)moveZ), (float)facing);
            tickMs = System.Diagnostics.Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        }
        catch (Exception e)
        {
            events.Add("Sim threw: " + e.Message);
            Console.WriteLine(e);
        }
        var snapStarted = System.Diagnostics.Stopwatch.GetTimestamp();
        var json = Snapshot();
        snapshotMs = System.Diagnostics.Stopwatch.GetElapsedTime(snapStarted).TotalMilliseconds;
        return json;
    }

    // A longer frame is played in several steps: ticked 30 times a second, bots arrived late at some
    // mechanics and died (P3 Apocalypse), at 60 every scenario clears.
    private const float LongestStep = 1f / 60f;

    private static void Step(float delta, Vector2 move, float facing)
    {
        if (multiplayer is { InSession: true } mp)
        {
            if (game!.GodMode) game.GodMode = false;
            if (game.Status >= SessionStatus.InZone) WalkPlayer(delta, move, facing);
            fake!.Frame(Unscaled(delta), d => { Natives.Tick(d); game.Tick(d); mp.Tick(d); });
            TickActions(delta);
            seats!.Tag(game.World.Party, guest: !mp.IsHost);
            RecordStay();
        }
        else if (game is { Status: >= SessionStatus.InZone })
        {
            WalkPlayer(delta, move, facing);
            fake!.Frame(Unscaled(delta), game.Tick);
            TickActions(delta);
            RecordStay();
        }
    }

    // In a session a stay in a duty begins and ends inside a tick, not in Start and Stop. The arena's states
    // follow in a later tick.
    private static void RecordStay()
    {
        var staying = game!.Status >= SessionStatus.InZone;
        if (staying && !recorder!.Recording)
        {
            recorder.Drain();
            newStay = true;
        }
        recorder!.Recording = staying;
    }

    // FakeGame.Frame scales by the clock's speed, which a step's own tick may have changed since.
    private static float Unscaled(float delta) => delta / fake!.ClientClock.Speed;

    // What the last Frame spent ticking the sim and writing the snapshot (which this snapshot reports
    // one frame late).
    private static double tickMs, snapshotMs;

    private static void WalkPlayer(float delta, Vector2 move, float facing)
    {
        if (DebugBotControl.Enabled || game!.World.Party.Player is not { } player) return;
        var input = fake!.PlayerInput;
        var conditions = fake.PlayerConditions;
        var actor = fake.BattleCharas.Player;
        if (input.PauseInput || input.TransitionInput || conditions.StatusAffliction || conditions.ControlAffliction) return;
        if (player.ConfusedChaseHeld || actor.Health == 0) return;
        if (rooted > 0) { input.MovementInputActive = false; return; }
        input.MovementInputActive = move.LengthSquared() > 0.0001f;
        if (input.MovementInputActive)
        {
            if (move.LengthSquared() > 1f) move = Vector2.Normalize(move);
            var step = move * AnoMech.Core.Game.Ai.AiManager.RunSpeed * SpeedOf(player) * delta;
            actor.Position += new Vector3(step.X, 0f, step.Y);
            actor.Rotation = float.IsNaN(facing) ? MathF.Atan2(move.X, move.Y) : facing;
        }
        else if (!float.IsNaN(facing))
            actor.Rotation = facing;
    }

    // FluffySim gives its bots reference gear at level 100 (FruCrystallizeTimeActions) and takes the
    // player's HP from the game. Below that level it has no numbers: the fakes' own.
    private static void GiveHealth(PartyRole role, IScenario fight)
    {
        var player = fake!.BattleCharas.Player;
        player.Health = player.MaxHealth = Natives.Data.DutyLevel(fight.Phase.Zone.TerritoryId) < 100 ? 100000u : role switch
        {
            PartyRole.MainTank or PartyRole.OffTank => 225000u,
            PartyRole.RegenHealer or PartyRole.ShieldHealer or PartyRole.CasterDps => 142000u,
            _ => 157000u,
        };
    }

    // In multiplayer the host's start reaches every seat inside the session: noticed here.
    private static IScenario? sharedFight;

    private static void NoticeSharedFight()
    {
        var fight = multiplayer is { InSession: true } ? game!.ActiveScenario : null;
        if (ReferenceEquals(fight, sharedFight)) return;
        sharedFight = fight;
        if (fight is not null && game!.World.Party.Player is not null) GiveHealth(game.World.Party.PlayerRole, fight);
    }

    // Sprint, Heavy and the like: a status's param is a percentage of movement speed that ParamEffect 1
    // takes off and 18 adds, summed (FluffySim's MovementSpeed, which scales only walks it orders itself).
    private static float SpeedOf(SimPlayer player)
    {
        var percent = 100f;
        foreach (var status in player.ActiveStatuses)
            percent += Natives.Data.Status(status.StatusId)?.ParamEffect switch { 18 => status.StatusParam, 1 => -status.StatusParam, _ => 0 };
        return MathF.Max(0f, percent / 100f);
    }

    private static string Snapshot()
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream))
        {
            w.WriteStartObject();
            w.WriteNumber("clock", clock);
            w.WriteNumber("speed", fake?.ClientClock.Speed ?? 1f);
            w.WriteNumber("tickMs", tickMs);
            w.WriteNumber("snapshotMs", snapshotMs);
            if (game is not null)
            {
                w.WriteNumber("t", game.World.Events.Elapsed);
                w.WriteString("status", game.Status.ToString());
                w.WriteBoolean("paused", game.Paused);
                if (multiplayer is { InSession: true }) w.WriteBoolean("together", multiplayer.Session.Started);
                var shown = game.ActiveScenario ?? scenario;
                w.WriteString("scenario", shown?.FullName());
                var origin = game.World.ScenarioOrigin;
                w.WriteStartArray("origin"); w.WriteNumberValue(origin.X); w.WriteNumberValue(origin.Y); w.WriteNumberValue(origin.Z); w.WriteEndArray();
                if (shown is not null)
                {
                    w.WriteNumber("territory", shown.Phase.Zone.TerritoryId);
                    w.WriteString("phase", shown.Phase.Name);
                }
                switch (game.World.Children.OfType<AnoMech.Core.Map.SimArenaBoundary>().FirstOrDefault()?.Shape)
                {
                    case AnoMech.Core.Map.CircleArena c: w.WriteStartObject("boundary"); w.WriteString("shape", "circle"); w.WriteNumber("size", c.Radius); w.WriteEndObject(); break;
                    case AnoMech.Core.Map.SquareArena q: w.WriteStartObject("boundary"); w.WriteString("shape", "square"); w.WriteNumber("size", q.HalfWidth); w.WriteEndObject(); break;
                }
                w.WriteStartArray("waymarks");
                foreach (var (slot, p) in waymarks.Placed)
                {
                    w.WriteStartObject();
                    w.WriteString("slot", slot.ToString());
                    w.WriteNumber("x", p.X); w.WriteNumber("y", p.Y); w.WriteNumber("z", p.Z);
                    w.WriteEndObject();
                }
                w.WriteEndArray();
                // Layers the phase forces on or off (keyed by the low 16 bits of the layout layer id);
                // the page draws the arena from these and the map-effect packets.
                // The scenario track (0 none, 1 the director's silence), and where its latest Play started it.
                w.WriteStartObject("bgm");
                w.WriteNumber("track", bgm!.CurrentTrack);
                w.WriteNumber("plays", bgm.Plays.Count);
                w.WriteNumber("offset", bgm.Plays.Count > 0 ? bgm.Plays[^1].Offset : 0);
                w.WriteEndObject();
                w.WriteStartArray("layers");
                foreach (var ((territory, key), active) in layout!.HeldLayerStates)
                {
                    w.WriteStartArray(); w.WriteNumberValue(key); w.WriteBooleanValue(active); w.WriteEndArray();
                }
                w.WriteEndArray();
                WriteActors(w);
                WriteEventObjects(w);
                WriteVfx(w);
                WriteTethers(w);
                WriteActions(w);
                WriteLearn(w);
            }
            if (newStay || recorder is { HasPending: true })
            {
                w.WriteStartArray("packets");
                if (newStay) { w.WriteStartObject(); w.WriteString("k", "newStay"); w.WriteEndObject(); }
                newStay = false;
                // The host's copy of what only another player's own client shows.
                foreach (var packet in recorder!.Drain().Where(p => p is not AnoMech.Multiplayer.ControlPacket { OwnerOnly: true }))
                    JsonSerializer.Serialize(w, packet);
                w.WriteEndArray();
            }
            w.WriteStartArray("acted");
            foreach (var (actor, action, target, spot, struck) in acted)
            {
                w.WriteStartObject();
                w.WriteNumber("actor", actor);
                w.WriteNumber("action", action);
                if (target != 0 && target != actor) w.WriteNumber("target", target);
                if (spot is { } at) { w.WriteStartArray("at"); w.WriteNumberValue(at.X); w.WriteNumberValue(at.Y); w.WriteNumberValue(at.Z); w.WriteEndArray(); }
                w.WriteStartArray("targets");
                foreach (var id in struck) w.WriteNumberValue(id);
                w.WriteEndArray();
                w.WriteEndObject();
            }
            acted.Clear();
            w.WriteEndArray();
            w.WriteStartArray("events");
            foreach (var e in events) w.WriteStringValue(e);
            lock (ConsoleLog.Pending)
            {
                foreach (var e in ConsoleLog.Pending) w.WriteStringValue(e);
                ConsoleLog.Pending.Clear();
            }
            events.Clear();
            w.WriteEndArray();
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    private enum CastStage { None, Running, Full }

    // With its bar full the client keeps an actor casting until the action itself arrives, which the server sends some
    // 0.3 s later; the sim's stand-in for it stops at the full bar.
    private static CastStage Casts(FakeCharacter a)
    {
        if (a.ActorCasts.Count == 0) return CastStage.None;
        if (a.IsCasting)
        {
            castClock[a.EntityId] = (a.ActorCasts.Count, a.ActionEffects.Count, clock);
            return CastStage.Running;
        }
        if (!castClock.TryGetValue(a.EntityId, out var was)) return CastStage.None;
        // An action that never comes must not hold its caster for good.
        if (was.Casts == a.ActorCasts.Count && was.Effects == a.ActionEffects.Count && a.CastActionId == a.ActorCasts[^1].ActionId
            && a.Health > 0 && a.CurrentCastTime >= a.TotalCastTime && clock - was.Full < 1f) return CastStage.Full;
        castClock.Remove(a.EntityId);
        return CastStage.None;
    }

    private static void WriteActors(Utf8JsonWriter w)
    {
        var world = game!.World;
        var roles = new Dictionary<uint, PartyRole>();
        foreach (var (role, member) in world.Party.FilledSlots())
            if (member.EntityId != 0) roles[member.EntityId] = role;
        var enemies = world.Children.OfType<SimEnemy>().Where(e => e.EntityId != 0).ToDictionary(e => e.EntityId);
        var seen = new HashSet<(uint, ushort, uint)>();

        w.WriteStartArray("actors");
        for (var slot = -1; slot < 100; ++slot)
        {
            var a = fake!.BattleCharas.ActorAt(slot);
            if (a is null) continue;
            w.WriteStartObject();
            w.WriteNumber("id", a.EntityId);
            w.WriteString("name", a.Name);
            w.WriteBoolean("player", slot < 0);
            if (roles.TryGetValue(a.EntityId, out var role))
            {
                w.WriteString("role", role.ToString());
                if (multiplayer is { InSession: true } mp && mp.Session.ClaimedBy.ContainsKey(role) && world.Party.Get(role) is SimNetworkPuppet remote)
                    w.WriteNumber("pace", remote.PoseVelocity.Length());
            }
            w.WriteNumber("job", a.ClassJob);
            w.WriteNumber("x", a.Position.X);
            w.WriteNumber("y", a.Position.Y);
            w.WriteNumber("z", a.Position.Z);
            w.WriteNumber("rot", a.Rotation);
            w.WriteBoolean("hidden", a.ModelHidden || !a.IsDrawObjectVisible && slot >= 0);
            w.WriteNumber("hp", a.Health);
            w.WriteNumber("maxHp", a.MaxHealth);
            w.WriteNumber("radius", a.HitboxRadius);
            if (spawns!.Scale(a.EntityId) is var scale and not 1f) w.WriteNumber("scale", scale);
            w.WriteBoolean("targetable", (a.TargetableStatus & 0x02) != 0);
            if (enemies.TryGetValue(a.EntityId, out var enemy))
            {
                w.WriteNumber("bnpcBase", enemy.BNpcBaseId);
                w.WriteNumber("modelChara", enemy.SpawnConfig.ModelCharaId);
                w.WriteString("displayName", enemy.DisplayName);
                w.WriteBoolean("hostile", enemy.SpawnConfig.IsHostile);
            }
            else if (spawns!.Configs.TryGetValue(a.EntityId, out var spawned))
            {
                w.WriteNumber("bnpcBase", spawned.BNpcBaseId);
                w.WriteNumber("modelChara", spawned.ModelCharaId);
                w.WriteString("displayName", a.Name);
                w.WriteBoolean("hostile", spawned.IsHostile);
            }
            if (Casts(a) is var casts and not CastStage.None)
            {
                var cast = a.ActorCasts[^1];
                var row = Natives.Data.Action(cast.ActionId);
                w.WriteStartObject("cast");
                w.WriteNumber("action", cast.ActionId);
                w.WriteString("name", row?.Name ?? "");
                w.WriteNumber("current", a.CurrentCastTime);
                w.WriteNumber("total", a.TotalCastTime);
                if (casts == CastStage.Full) w.WriteBoolean("full", true);
                if (cast.OmenDelay > 0) w.WriteNumber("omenDelay", cast.OmenDelay);
                w.WriteNumber("rot", cast.Rotation);
                w.WriteNumber("x", cast.Position.X);
                w.WriteNumber("y", cast.Position.Y);
                w.WriteNumber("z", cast.Position.Z);
                if (row is not null)
                {
                    w.WriteNumber("castType", (int)row.CastType);
                    w.WriteNumber("range", row.EffectRange);
                    w.WriteNumber("width", row.XAxisModifier);
                    if (row.OmenPath is { } omen) w.WriteString("omen", omen);
                    w.WriteBoolean("targetArea", row.TargetArea);
                }
                if (cast.Target is { } target) w.WriteNumber("target", target.ObjectId);
                w.WriteEndObject();
            }
            var form = 0;
            w.WriteStartArray("statuses");
            // FakeCharacter.Statuses regroups every slot with LINQ on each read; too slow per frame here.
            foreach (var s in a.StatusSlots)
            {
                if (s.StatusId == 0) continue;
                var key = (StatusId: s.StatusId, Source: FakeCharacter.StatusSource(s.SourceEntityId));
                var k = (a.EntityId, key.StatusId, key.Source);
                if (!seen.Add(k)) continue;
                if (!statusClock.TryGetValue(k, out var entry) || Math.Abs(entry.Remaining - s.RemainingTime) > 0.01f)
                    statusClock[k] = entry = (s.RemainingTime, clock);
                var row = Natives.Data.Status(key.StatusId);
                if (row is { Transfiguration: true }) form = s.Param;
                w.WriteStartObject();
                w.WriteNumber("id", key.StatusId);
                w.WriteString("name", row?.Name ?? "");
                w.WriteNumber("param", s.Param);
                w.WriteNumber("remaining", s.RemainingTime <= 0 ? 0 : Math.Max(0, entry.Remaining - (clock - entry.SeenAt)));
                w.WriteNumber("source", key.Source);
                if (row is { ParamEffect: AttachedVfx.LoopByParam } && s.Param != 0) w.WriteNumber("loop", s.Param);
                w.WriteEndObject();
            }
            w.WriteEndArray();
            if (form != 0) w.WriteNumber("form", form);
            w.WriteEndObject();
        }
        w.WriteEndArray();
        foreach (var stale in statusClock.Keys.Where(k => !seen.Contains(k)).ToList()) statusClock.Remove(stale);
    }

    private static void WriteEventObjects(Utf8JsonWriter w)
    {
        w.WriteStartArray("eobjs");
        foreach (var o in fake!.EventObjects.Objects.Where(o => o.Exists))
        {
            w.WriteStartObject();
            w.WriteNumber("id", o.EntityId);
            w.WriteNumber("eobj", o.SpawnConfig.EObjId);
            w.WriteNumber("state", o.SpawnConfig.TimelineState);
            w.WriteNumber("x", o.Position.X);
            w.WriteNumber("y", o.Position.Y);
            w.WriteNumber("z", o.Position.Z);
            w.WriteNumber("rot", o.Rotation);
            w.WriteBoolean("hidden", o.SpawnConfig.Hidden);
            w.WriteEndObject();
        }
        w.WriteEndArray();
    }

    private const float FireAndForgetSeconds = 6f;

    private static void WriteVfx(Utf8JsonWriter w)
    {
        w.WriteStartArray("vfx");
        foreach (var s in fake!.Vfx.StaticSpawns)
        {
            if (s.Handle.RemoveCalls > 0) continue;
            if (!vfxBorn.TryGetValue(s.Handle, out var born)) vfxBorn[s.Handle] = born = clock;
            var age = clock - born;
            if (!s.Path.Contains("omen") && age > FireAndForgetSeconds) continue;
            w.WriteStartObject();
            w.WriteString("path", s.Path);
            w.WriteNumber("x", s.Placement.Position.X);
            w.WriteNumber("y", s.Placement.Position.Y);
            w.WriteNumber("z", s.Placement.Position.Z);
            w.WriteNumber("rot", s.Placement.Rotation);
            w.WriteNumber("sx", s.Scale.X);
            w.WriteNumber("sy", s.Scale.Y);
            w.WriteNumber("sz", s.Scale.Z);
            w.WriteNumber("age", age);
            w.WriteEndObject();
        }
        w.WriteEndArray();
    }

    private static void WriteTethers(Utf8JsonWriter w)
    {
        w.WriteStartArray("tethers");
        foreach (var t in game!.World.Children.OfType<SimTether>().Where(t => t.IsActive))
        {
            if (t.A is not { EntityId: not 0 } a || t.B is not { EntityId: not 0 } b) continue;
            w.WriteStartObject();
            w.WriteNumber("id", t.TetherId);
            w.WriteNumber("a", a.EntityId);
            w.WriteNumber("b", b.EntityId);
            w.WriteEndObject();
        }
        w.WriteEndArray();
    }
}
