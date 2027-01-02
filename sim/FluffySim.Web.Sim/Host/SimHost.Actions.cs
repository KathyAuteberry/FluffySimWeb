using System.Numerics;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using AnoMech;
using AnoMech.Core.Game;
using AnoMech.Core.Native.Interfaces;
using AnoMech.Core.SimObjects;
using AnoMech.Core.UserActions;
using AnoMech.Scenarios;
using AnoMech.Tests;
using FFXIVClientStructs.FFXIV.Client.Game;

namespace FluffySim.Web.Host;

// The player's own buttons, standing in for the game client's side of FluffySim's UserActions: which
// actions a job has, their cooldowns and cast bars. What a press does is FluffySim's to say.
public static partial class SimHost
{
    private const float AttackRecast = 2.5f;
    private const float AllyRange = 30f;
    // As AutoAttackHandler's.
    private const float MeleeRange = 2.1f, RangedRange = 25f;

    // Seconds until an action, or the cooldown group it shares, is wholly recovered.
    private static readonly Dictionary<int, float> recasts = new();
    private static (uint Action, ulong Target, Vector3? Spot)? casting;
    private static float actedAt;
    // Seconds a limit break still holds the player on the spot, unable to act.
    private static float rooted;

    // A tank in the player's seat has to mitigate what the plugin's own setting says they must.
    [JSExport]
    public static void SetTankMitigation(bool required) => Plugin.Config.EnableTankMitigation = required;

    // The buttons of a seat's job in a scenario, at the level its duty syncs to.
    [JSExport]
    public static string Hotbar(string scenarioId, int job)
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream))
        {
            w.WriteStartArray();
            foreach (var (button, id) in Buttons(game!.Catalog.Scenarios.FirstOrDefault(s => s.FullName() == scenarioId), (byte)job))
            {
                var row = id == 0 ? null : Natives.Data.Action(id);
                w.WriteStartObject();
                w.WriteNumber("id", id);
                w.WriteStartArray("forms");
                foreach (var form in button.Ids) w.WriteNumberValue(form);
                w.WriteEndArray();
                w.WriteString("name", button.Kind switch { ButtonKind.LimitBreak => "Limit Break", ButtonKind.Attack => "Attack", _ => row?.Name ?? "" });
                w.WriteString("kind", button.Kind.ToString());
                w.WriteString("target", button.Target.ToString());
                w.WriteNumber("status", button.Status);
                w.WriteNumber("cast", row?.CastSeconds ?? 0);
                w.WriteNumber("recast", Recast(button, id));
                w.WriteNumber("charges", button.Charges);
                w.WriteEndObject();
            }
            w.WriteEndArray();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    private static readonly HotbarAction LimitBreak = new(ButtonKind.LimitBreak, [0], 0);

    private static IEnumerable<(HotbarAction Button, uint Id)> Buttons(AnoMech.Scenarios.IScenario? shown, byte job)
    {
        var level = (shown is null ? null : Natives.Data.DutyLevel(shown.Phase.Zone.TerritoryId)) ?? 100;
        foreach (var button in HotbarActions.Of(job).Where(b => level <= b.Until))
        {
            var id = button.Ids.FirstOrDefault(i => Natives.Data.Action(i) is { } row && row.ClassJobLevel <= level);
            if (button.Kind == ButtonKind.Interrupt)
            {
                // Only The Holy See has a cast that can be interrupted.
                if (id != 0 && shown is AnoMech.Scenarios.DsrNative.HolySee.DsrHolySeeScenario) yield return (button, id);
            }
            else if (id != 0 && (JobActions.Knows(id) || PracticeDefensiveActions.IsSupported(id))) yield return (button, id);
        }
        // Only The Epic of Alexander asks who has hit an enemy (the Living Liquid's dolls).
        if (shown?.GetType().Namespace?.Contains(".Tea") == true)
            yield return (new(ButtonKind.Attack, [HotbarActions.Attack], 0, ButtonTarget.Enemy), JobActions.AutoAttackActionId(job));
        yield return (LimitBreak, 0);
    }

    private static float Recast(HotbarAction button, uint id) => button.Kind switch
    {
        ButtonKind.LimitBreak => 0,
        ButtonKind.Attack => AttackRecast,
        _ => DataminingGameData.RecastData(id).Recast,
    };

    // Actions of one group share their cooldown; those without one keep their own.
    private static int Group(HotbarAction button, uint id)
        => button.Kind is not (ButtonKind.LimitBreak or ButtonKind.Attack) && DataminingGameData.RecastData(id).Group is var group and > 0 ? group : -(int)id;

    // Presses a button at `target` (an entity id; 0: none picked). Returns what happened, for the page's
    // log, or "" when nothing did.
    [JSExport]
    // x, z: the spot on the ground under the pointer, in world space, for an action placed there; NaN without one.
    public static string UseAction(int action, double target, double x, double z)
    {
        if (game is not { Status: >= SessionStatus.Running } || game.Paused || DebugBotControl.Enabled) return "";
        if (game.World.Party.Player is not { } player || !player.IsAlive() || player.ActionsLocked || casting is not null || rooted > 0) return "";
        var actor = fake!.BattleCharas.Player;
        var input = fake.PlayerInput;
        if (actor.Health == 0 || input.PauseInput || input.TransitionInput || fake.PlayerConditions.StatusAffliction) return "";
        var (button, id) = Buttons(game.ActiveScenario ?? scenario, actor.ClassJob).FirstOrDefault(b => b.Id == (uint)action);
        if (button is null) return "";
        var recast = Recast(button, id);
        var group = Group(button, id);
        var recovering = recasts.GetValueOrDefault(group);
        if (recovering > recast * (button.Charges - 1) + 0.0001f) return "";
        if (button.Kind == ButtonKind.LimitBreak)
        {
            id = LimitBreakHandler.ActionId(actor.ClassJob, game.World.Party.LimitBreak.FilledBars);
            if (id == 0) return "";
        }
        if (Aim(button, id, player, (uint)target) is not { } aimed) return $"{(button.Kind == ButtonKind.Attack ? "Attack" : Natives.Data.ActionName(id))}: no target in reach";
        Vector3? spot = Natives.Data.Action(id)?.TargetArea == true ? Spot(player, (uint)target, x, z) : null;
        if (recast > 0) recasts[group] = recovering + recast;
        if (button.Kind != ButtonKind.Attack) input.PressAction();
        if (Natives.Data.Action(id) is { CastSeconds: > 0 } row && button.Kind != ButtonKind.Attack)
        {
            casting = (id, aimed, spot);
            (actor.IsCasting, actor.CastActionId, actor.CurrentCastTime, actor.TotalCastTime) = (true, id, 0, row.CastSeconds);
            actor.ActorCasts.Add(new ActorCastData(id, ActionType.Action, row.CastSeconds, 0, true, player.Rotation,
                (spot ?? player.Position) + game.World.ScenarioOrigin, aimed, null));
            Act(PlayerActionStep.CastStarted, id, aimed, row.CastSeconds, spot);
            if (LimitBreakHandler.IsLimitBreak(id)) new LimitBreakHandler().OnCastStart(ActionType.Action, id);
            return "";
        }
        return Resolve(player, id, aimed, spot);
    }

    // How far each action goes. FluffySim has no use for it, so its sheet reader leaves it out.
    private static readonly Dictionary<uint, float> ranges = new();

    private static void ReadRanges(string csv)
    {
        ranges.Clear();
        var lines = csv.Split('\n');
        if (!lines[0].TrimEnd().EndsWith(",Range")) return; // A folder from before.
        foreach (var line in lines.Skip(1))
            if (uint.TryParse(line.AsSpan(0, Math.Max(0, line.IndexOf(','))), out var id) && float.TryParse(line.AsSpan(line.LastIndexOf(',') + 1), out var range) && range > 0)
                ranges[id] = range;
    }

    // Range and radius of the action a button stands for now, when it is placed on the ground; else "".
    [JSExport]
    public static string Ground(int action)
    {
        if (game is not { Status: >= SessionStatus.Running, Paused: false } || DebugBotControl.Enabled || casting is not null || rooted > 0) return "";
        if (game.World.Party.Player is not { } player || !player.IsAlive() || player.ActionsLocked) return "";
        var job = fake!.BattleCharas.Player.ClassJob;
        var (button, id) = Buttons(game.ActiveScenario ?? scenario, job).FirstOrDefault(b => b.Id == (uint)action);
        if (button is null || recasts.GetValueOrDefault(Group(button, id)) > Recast(button, id) * (button.Charges - 1) + 0.0001f) return "";
        if (button.Kind == ButtonKind.LimitBreak) id = LimitBreakHandler.ActionId(job, game.World.Party.LimitBreak.FilledBars);
        return id != 0 && Natives.Data.Action(id) is { TargetArea: true } row && ranges.TryGetValue(id, out var range)
            ? FormattableString.Invariant($"{range},{row.EffectRange}") : "";
    }

    // Where a ground action goes, scenario-local: under the pointer, or at the picked character, or at the player.
    private static Vector3 Spot(SimPlayer player, uint picked, double x, double z)
    {
        var world = game!.World;
        if (!double.IsNaN(x) && !double.IsNaN(z)) return new((float)x - world.ScenarioOrigin.X, player.Position.Y, (float)z - world.ScenarioOrigin.Z);
        return world.Children.OfType<SimEnemy>().FirstOrDefault(e => e.IsActive && picked != 0 && e.EntityId == picked)?.Position
            ?? world.Party.ActiveMembers().FirstOrDefault(m => picked != 0 && m.EntityId == picked)?.Position ?? player.Position;
    }

    // The picked character if the action can go there. Without one an enemy's action takes the nearest
    // enemy and an ally's the player, or, where it can't be used on oneself, the other tank: the game
    // would ask for a target first.
    private static ulong? Aim(HotbarAction button, uint id, SimPlayer player, uint picked)
    {
        switch (button.Target)
        {
            case ButtonTarget.Self when button.Kind == ButtonKind.LimitBreak && Natives.Data.Action(id) is { CanTargetSelf: false, TargetArea: false }:
                return Foe(ranges.GetValueOrDefault(id, MeleeRange));
            case ButtonTarget.Enemy when button.Kind == ButtonKind.Interrupt:
                return Foe(id == HotbarActions.HeadGrazeId ? RangedRange : MeleeRange, interrupt: true);
            case ButtonTarget.Enemy when button.Kind != ButtonKind.EnemyDebuff:
                return Foe(button.Kind == ButtonKind.Attack ? (actionReaches(id) ? RangedRange : MeleeRange) : RangedRange);
            case ButtonTarget.Ally:
            {
                var row = Natives.Data.Action(id)!;
                var members = game!.World.Party.ActiveMembers().Where(m => m.IsAlive()).ToArray();
                var ally = members.FirstOrDefault(m => m.EntityId == picked && (row.CanTargetSelf || m != player));
                if (ally is null && !row.CanTargetSelf) ally = members.FirstOrDefault(m => m != player && AnoMech.Core.EnemyActions.DamageCheck.IsTank(m));
                ally ??= row.CanTargetSelf ? player : null;
                return ally is not null && Gap(player, ally) <= AllyRange ? (ulong)ally.GameObjectId : null;
            }
            default:
                return (ulong)player.GameObjectId;
        }

        ulong? Foe(float reach, bool interrupt = false)
        {
            var enemies = game!.World.Children.OfType<SimEnemy>().Where(e => e is { IsActive: true, Targetable: true, EntityId: not 0 }).ToArray();
            var enemy = enemies.FirstOrDefault(e => e.EntityId == picked) ?? enemies.OrderByDescending(e => interrupt && Interruptible(e)).ThenBy(e => Gap(player, e)).FirstOrDefault();
            return enemy is not null && Gap(player, enemy) <= reach ? (ulong)enemy.GameObjectId : null;
        }
        static bool Interruptible(SimEnemy enemy)
            => fake!.BattleCharas.Find(enemy.EntityId) is { IsCasting: true } actor && actor.ActorCasts.LastOrDefault().Interruptible;
        static bool actionReaches(uint id) => id == JobActions.ShotActionId || fake!.BattleCharas.Player.ClassJob == (byte)JobId.Dancer;
    }

    private static float Gap(SimCharacter a, SimCharacter b)
        => new Vector2(a.Position.X - b.Position.X, a.Position.Z - b.Position.Z).Length() - a.HitboxRadius - b.HitboxRadius;

    private static void Act(PlayerActionStep step, uint id, ulong target, float seconds = 0, Vector3? spot = null)
        => fake!.UserActions.Act(new PlayerAction(step, ActionType.Action, id, target, seconds, spot));

    // As UserActions.ResolveAction, without what lives in the client: job gauges and combos.
    private static string Resolve(SimPlayer player, uint id, ulong target, Vector3? spot = null)
    {
        var world = game!.World;
        acted.Add((player.EntityId, id, (uint)target, spot is { } at ? at + world.ScenarioOrigin : null, Struck(player, id, target)));
        if (PracticeDefensiveActions.Apply(player, id)) Act(PlayerActionStep.Resolved, id, target, spot: spot);
        else
        {
            Act(PlayerActionStep.Resolved, id, target, spot: spot);
            if (id == JobActions.Provoke) new LocalProvokeHandler().OnAction(ActionType.Action, id, (uint)target);
            else
            {
                if (AutoAttackHandler.IsAutoAttack(id)) player.CountAutoAttackSwing();
                else
                {
                    JobActions.ClearStatuses(player, id);
                    try { JobActions.ApplyEffects(player, id, target, Random.Shared); }
                    // A gauge is the client's; an action's statuses come before its gauge.
                    catch (InvalidOperationException) { }
                    world.NotifyActionResolved(player, id, target, spot);
                    // Only now, as it empties the gauge a fight may still look at.
                    if (LimitBreakHandler.IsLimitBreak(id))
                    {
                        rooted = LimitBreakHandler.AnimationLock(fake!.BattleCharas.Player.ClassJob, id);
                        new LimitBreakHandler().OnAction(ActionType.Action, id);
                    }
                }
                new EnemyHitHandler().OnAction(ActionType.Action, id, target);
            }
        }
        return AutoAttackHandler.IsAutoAttack(id) ? "Attack" : Natives.Data.ActionName(id);
    }

    // Who shows the action landing on them: a tank's or healer's limit break reaches the whole party.
    private static uint[] Struck(SimPlayer player, uint id, ulong target)
        => LimitBreakHandler.IsLimitBreak(id) && Natives.Data.Action(id) is { CanTargetSelf: true }
            ? [.. game!.World.Party.ActiveMembers().Where(m => m.IsAlive()).Select(m => m.EntityId)]
            : target != 0 && target != (ulong)player.GameObjectId ? [(uint)target] : [];

    // Once a step, while the run isn't paused: cooldowns run down, and a cast goes off or breaks.
    private static void TickActions(float delta)
    {
        if (game is not { Paused: false }) return;
        // A host's next run starts without the page asking for it.
        if (game.World.Events.Elapsed < actedAt) ResetActions();
        actedAt = game.World.Events.Elapsed;
        foreach (var group in recasts.Keys.ToArray())
            if ((recasts[group] -= delta) <= 0) recasts.Remove(group);
        rooted = MathF.Max(0f, rooted - delta);
        if (casting is not { } cast) return;
        var actor = fake!.BattleCharas.Player;
        var left = actor.TotalCastTime - actor.CurrentCastTime;
        var broken = actor.CastActionId != cast.Action || game.World.Party.Player is not { } player || !player.IsAlive() || player.ActionsLocked;
        // Walking breaks it until the last moments, as CastInterruptHandler has it.
        if (!broken && left > Plugin.Config.CastInterruptThreshold && fake.PlayerInput.MovementInputActive) broken = true;
        if (broken)
        {
            StopCast();
            Act(PlayerActionStep.Interrupted, cast.Action, cast.Target, spot: cast.Spot);
            recasts.Remove(Group(new(ButtonKind.Cleanse, [cast.Action], 0), cast.Action));
        }
        else if (!actor.IsCasting || left <= 0)
        {
            StopCast();
            events.Add($"You use {Resolve(game.World.Party.Player!, cast.Action, cast.Target, cast.Spot)}.");
        }
    }

    private static void StopCast()
    {
        casting = null;
        var actor = fake!.BattleCharas.Player;
        (actor.IsCasting, actor.CastActionId) = (false, 0);
    }

    private static void ResetActions()
    {
        recasts.Clear();
        rooted = 0;
        if (casting is not null) StopCast();
    }

    // The limit break's bars, the cooldowns under way as [action, seconds], and the player's own cast.
    private static void WriteActions(Utf8JsonWriter w)
    {
        w.WriteNumber("limitBreak", game!.World.Party.LimitBreak.FilledBars);
        w.WriteStartArray("recasts");
        if (recasts.Count > 0)
            foreach (var (button, id) in Buttons(game.ActiveScenario ?? scenario, fake!.BattleCharas.Player.ClassJob))
                if (recasts.TryGetValue(Group(button, id), out var left)) { w.WriteStartArray(); w.WriteNumberValue(id); w.WriteNumberValue(MathF.Round(left, 2)); w.WriteEndArray(); }
        w.WriteEndArray();
        if (casting is not { } cast) return;
        var actor = fake!.BattleCharas.Player;
        w.WriteStartObject("casting");
        w.WriteString("name", Natives.Data.ActionName(cast.Action));
        w.WriteNumber("current", actor.CurrentCastTime);
        w.WriteNumber("total", actor.TotalCastTime);
        w.WriteEndObject();
    }
}
