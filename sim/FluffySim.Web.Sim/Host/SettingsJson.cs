using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using AnoMech;
using AnoMech.Core.Game.Party;
using AnoMech.Scenarios;
using AnoMech.Windows;

namespace FluffySim.Web.Host;

public static class SettingsJson
{
    // Some windows ask the plugin's main window for the seat chosen there. The page has none: this one was never
    // opened and only knows the seat.
    public static void ChooseSeat(PartyRole seat)
    {
        if (Plugin.MainWindow is null)
            AnoMech.Tests.DalamudServices.Install(nameof(Plugin.MainWindow), RuntimeHelpers.GetUninitializedObject(typeof(MainWindow)));
        SeatField.SetValue(Plugin.MainWindow, (PartyRole?)seat);
    }

    private static readonly FieldInfo SeatField = typeof(MainWindow).GetField("_roleOverride", BindingFlags.NonPublic | BindingFlags.Instance)
        ?? throw new MissingFieldException(nameof(MainWindow), "_roleOverride");

    // The form for the page (web/src/settings.ts Form).
    public static string Write(ScenarioSettings settings, IReadOnlyList<string>? ignored = null)
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream))
        {
            w.WriteStartObject();
            Rows(w, "fight", settings.Fight);
            Rows(w, "players", settings.PerPlayer);
            Strings(w, "conflicts", settings.Conflicts);
            Strings(w, "shown", settings.Shown);
            Strings(w, "ignored", ignored ?? []);
            w.WriteStartObject("changed");
            foreach (var (key, value) in settings.Changed) w.WriteString(key, value);
            w.WriteEndObject();
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    // A guest's: what the host has set, in FluffySim's words.
    public static string Guest(IReadOnlyList<string> host)
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream))
        {
            w.WriteStartObject();
            Strings(w, "host", host);
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    private static void Rows(Utf8JsonWriter w, string name, IEnumerable<SettingsRow> rows)
    {
        w.WriteStartArray(name);
        foreach (var row in rows)
        {
            w.WriteStartObject();
            if (row.Label is not null) w.WriteString("label", row.Label.TrimEnd(':'));
            if (row.Tip is not null) w.WriteString("tip", row.Tip);
            w.WriteStartArray("items");
            foreach (var c in row.Items)
            {
                w.WriteStartObject();
                w.WriteString("kind", c.Kind);
                if (c.Key.Length > 0) w.WriteString("key", c.Key);
                w.WriteString("text", c.Text);
                if (c.Tip is not null) w.WriteString("tip", c.Tip);
                if (c.Disabled) w.WriteBoolean("disabled", true);
                if (c.HasValue) w.WriteNumber("value", Math.Round(c.Value, 3));
                if (c.Min is { } min) w.WriteNumber("min", min);
                if (c.Max is { } max) w.WriteNumber("max", max);
                if (c.Kind == "number") w.WriteNumber("step", c.Step);
                if (c.Kind == "choice")
                {
                    w.WriteStartArray("choices");
                    foreach (var choice in c.Choices)
                    {
                        w.WriteStartObject();
                        w.WriteString("name", choice.Name);
                        w.WriteString("key", choice.Key);
                        if (choice.Disabled) w.WriteBoolean("disabled", true);
                        if (choice.Tip is not null) w.WriteString("tip", choice.Tip);
                        w.WriteEndObject();
                    }
                    w.WriteEndArray();
                }
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        }
        w.WriteEndArray();
    }

    private static void Strings(Utf8JsonWriter w, string name, IEnumerable<string> values)
    {
        w.WriteStartArray(name);
        foreach (var value in values) w.WriteStringValue(value);
        w.WriteEndArray();
    }
}
