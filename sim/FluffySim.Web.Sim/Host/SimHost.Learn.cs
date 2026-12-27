using System.Numerics;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using AnoMech;
using AnoMech.Core.Game;
using AnoMech.Core.Game.Learn;
using AnoMech.Core.Native.Interfaces;
using AnoMech.Core.SimObjects;

namespace FluffySim.Web.Host;

// Learn Mode as FluffySim keeps it: its orders, texts, cues, pauses and grades, written out for the
// page to draw. What the plugin's LearnPanelWindow and LearnOverlay read is what is written here.
public static partial class SimHost
{
    // AiManager.ActionGraceSeconds: AiManager.UseAction asks 5 s ahead and takes the press until this long
    // after its moment. Pressed at once, a 6 s effect like Arm's Length can run out before the hit.
    private const float ActionGraceSeconds = 1f;
    private const int UpcomingShown = 2;

    private static bool learning;
    private static readonly Dictionary<string, (object? From, string Json)> learnSent = [];

    // For the runs started from now on: Learn Mode itself, and the plugin's two settings for it.
    [JSExport]
    public static void SetLearn(bool learn, bool pauseOnNewDebuffs, bool slowMotion)
    {
        learning = learn;
        Plugin.Config.LearnPauseOnNewDebuffs = pauseOnNewDebuffs;
        Plugin.Config.LearnSlowMotion = slowMotion;
    }

    private static void WriteLearn(Utf8JsonWriter w)
    {
        if (game!.World.Guidance is not { } guidance || game.LearnAssist is not { } assist)
        {
            learnSent.Clear();
            return;
        }
        var coordinates = game.World.Coordinates;
        var player = game.World.Party.Player;
        var now = guidance.Now;
        w.WriteStartObject("learn");
        w.WriteNumber("started", float.IsNaN(guidance.StartedAt) ? now : guidance.StartedAt);

        // Said once, and again when they change: the timeline bar, the debuff sheet and the lines to decode.
        var shown = game.ActiveScenario;
        Once(w, "timeline", guidance.Timeline, x => guidance.Timeline.Select(m => new { time = m.Time, name = m.Name }));
        Once(w, "sheet", shown?.LearnSheet, _ => shown?.LearnSheet is { } s
            ? new { columns = s.Columns, icon = s.IconColumn, rows = s.Rows.Select(r => new { given = r.GivenAt, resolves = r.ResolvesAt, status = r.StatusId, cells = r.Cells }) } : null);

        if (guidance.CurrentMove is { } current) WriteStep(w, "current", current);
        w.WriteStartArray("upcoming");
        foreach (var step in guidance.Upcoming.Take(UpcomingShown)) WriteStep(w, null, step);
        w.WriteEndArray();
        w.WriteStartArray("actions");
        foreach (var step in guidance.OpenActions) WriteStep(w, null, step);
        w.WriteEndArray();

        w.WriteStartArray("cues");
        if (player is not null)
            foreach (var cue in guidance.ActiveCues)
            {
                w.WriteStartObject();
                w.WriteString("kind", cue.Kind.ToString());
                w.WriteNumber("resolves", cue.ResolvesAt);
                if (cue.IsFacing)
                {
                    if (cue.FacingFrom(player.Position) is { } facing) { w.WriteStartArray("facing"); w.WriteNumberValue(Round(facing.X)); w.WriteNumberValue(Round(facing.Z)); w.WriteEndArray(); }
                    w.WriteBoolean("right", cue.IsFacingRight(player.Placement()));
                }
                else w.WriteBoolean("right", player.IsActing == (cue.Kind == CueKind.KeepMoving));
                w.WriteEndObject();
            }
        w.WriteEndArray();

        w.WriteStartArray("obstacles");
        foreach (var circle in guidance.Obstacles.OfType<AnoMech.Core.Game.Geometry.CircleObstacle>())
        {
            var at = coordinates.ToGlobal(new Vector3(circle.Center.X, 0f, circle.Center.Y));
            w.WriteStartArray(); w.WriteNumberValue(Round(at.X)); w.WriteNumberValue(Round(at.Z)); w.WriteNumberValue(Round(circle.Radius)); w.WriteEndArray();
        }
        w.WriteEndArray();

        w.WriteStartArray("notes");
        foreach (var note in assist.NotesShownAt(now)) WriteNote(w, note);
        w.WriteEndArray();

        if (guidance.Steps.LastOrDefault(IsGraded) is { GradedAt: { } gradedAt } graded)
        {
            w.WriteStartObject("graded");
            w.WriteString("title", graded.Kind == GuidanceKind.Action ? Describe(graded) : GuidanceText.Title(graded.Label));
            w.WriteString("grade", graded.Grade.ToString());
            w.WriteNumber("at", gradedAt);
            w.WriteBoolean("press", graded.Kind == GuidanceKind.Action);
            w.WriteEndObject();
        }

        if (assist.AutoPaused && game.Paused)
        {
            w.WriteStartObject("paused");
            w.WriteStartArray("rows");
            var rows = shown?.LearnSheet?.Rows.ToList() ?? [];
            foreach (var row in assist.PausedForRows) w.WriteNumberValue(rows.IndexOf(row));
            w.WriteEndArray();
            w.WriteStartArray("notes");
            foreach (var note in assist.PausedForNotes) WriteNote(w, note);
            w.WriteEndArray();
            w.WriteEndObject();
        }

        if (guidance.Finished || guidance.PlayerDown || game.Status is SessionStatus.Failed or SessionStatus.Frozen)
        {
            w.WriteStartObject("report");
            w.WriteBoolean("cleared", guidance.Cleared);
            w.WriteBoolean("down", guidance.PlayerDown);
            w.WriteStartArray("steps");
            foreach (var step in guidance.Steps.Where(IsGraded))
            {
                w.WriteStartObject();
                if (step.Deadline is { } due) w.WriteNumber("deadline", due);
                w.WriteString("grade", step.Grade.ToString());
                w.WriteString("text", Describe(step));
                w.WriteBoolean("press", step.Kind == GuidanceKind.Action);
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        }
        w.WriteEndObject();

        static bool IsGraded(GuidanceStep step) => step.Grade is not (StepGrade.Pending or StepGrade.Skipped);

        string Describe(GuidanceStep step) => GuidanceText.Describe(step, guidance.Texts, id => Natives.Data.ActionName(id));

        void WriteStep(Utf8JsonWriter w, string? name, GuidanceStep step)
        {
            if (name is null) w.WriteStartObject(); else w.WriteStartObject(name);
            w.WriteString("label", step.Label);
            w.WriteString("text", Describe(step));
            w.WriteString("kind", step.Kind.ToString());
            w.WriteNumber("issued", step.IssuedAt);
            if (step.Deadline is { } due) w.WriteNumber("deadline", due);
            w.WriteBoolean("reached", step.Reached);
            if (step.Kind == GuidanceKind.Action)
            {
                w.WriteNumber("action", step.ActionId);
                if (step is { Label: "UseAction", Deadline: { } until }) w.WriteNumber("press", until - ActionGraceSeconds);
                w.WriteString("name", Natives.Data.ActionName(step.ActionId));
            }
            else
            {
                var at = coordinates.ToGlobal(step.Aim);
                w.WriteNumber("x", Round(at.X));
                w.WriteNumber("z", Round(at.Z));
                w.WriteNumber("reach", guidance.ReachFor(step));
                w.WriteBoolean("sprint", step.Sprint);
                w.WriteBoolean("turn", step is { Facing: not null, InPlace: true });
                // The way a bot would walk it, round the obstacles.
                if (name is not null && !step.Reached && player is not null)
                {
                    w.WriteStartArray("route");
                    foreach (var point in guidance.Route(player.Position, step))
                    {
                        var p = coordinates.ToGlobal(point);
                        w.WriteStartArray(); w.WriteNumberValue(Round(p.X)); w.WriteNumberValue(Round(p.Z)); w.WriteEndArray();
                    }
                    w.WriteEndArray();
                }
            }
            w.WriteEndObject();
        }
    }

    private static void WriteNote(Utf8JsonWriter w, LearnNote note)
    {
        w.WriteStartObject();
        w.WriteString("title", note.Title);
        w.WriteStartArray("lines");
        foreach (var line in note.Lines) w.WriteStringValue(line);
        w.WriteEndArray();
        w.WriteEndObject();
    }

    private static void Once(Utf8JsonWriter w, string name, object? from, Func<object?, object?> shape)
    {
        if (learnSent.TryGetValue(name, out var sent) && ReferenceEquals(sent.From, from)) return;
        var json = JsonSerializer.Serialize(shape(from));
        if (sent.Json != json)
        {
            w.WritePropertyName(name);
            w.WriteRawValue(json);
        }
        learnSent[name] = (from, json);
    }

    private static float Round(float value) => MathF.Round(value, 3);
}
