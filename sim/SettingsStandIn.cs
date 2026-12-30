// The ImGui that FluffySim's settings windows draw with, as the page knows it: nothing is drawn, each control is
// written down. It stands in FluffySim's own namespace, where a name is looked up before the usings above it, so the
// windows compile unchanged; everything outside AnoMech.Scenarios keeps Dalamud's, by the two names below.
//
// A change by the visitor is one more drawing in which that one control answers "changed" with the new value, as
// ImGui would in the frame of the click.
global using ImGui = Dalamud.Bindings.ImGui.ImGui;
global using ImGuiHelpers = Dalamud.Interface.Utility.ImGuiHelpers;
using System.Text;
using Dalamud.Bindings.ImGui;
using System.Numerics;

namespace AnoMech.Scenarios;

internal static class ImGuiHelpers { public const float GlobalScale = 1f; }

internal static class ImGui
{
    internal static SettingsRecording Now = new();

    public static bool BeginTable(string id, int columns, ImGuiTableFlags flags = 0) { Now.Table = true; return true; }
    public static void EndTable() { Now.Table = false; Now.NextRow(); }
    public static void TableNextRow() => Now.NextRow();
    public static bool TableSetColumnIndex(int column) { Now.Column = column; return true; }
    public static void SameLine() => Now.SameLine();
    public static void Separator() => Now.NextRow();
    public static void Spacing() { }
    public static void AlignTextToFramePadding() { }
    public static void SetNextItemWidth(float width) { }

    public static void BeginDisabled(bool disabled = true) => Now.Disabled.Push(disabled);
    public static void EndDisabled() => Now.Disabled.Pop();
    // A tooltip is asked for right after its item: every item is taken as hovered, and keeps what it would show.
    public static bool IsItemHovered(ImGuiHoveredFlags flags = 0) => true;
    public static void SetTooltip(string text) => Now.Tip(text);

    public static void TextUnformatted(string text) => Now.Text("text", text);
    public static void TextWrapped(string text) => Now.Text("text", text);
    public static void TextDisabled(string text) => Now.Text("dim", text);
    public static void TextColored(Vector4 color, string text) => Now.Text("warn", text);
    public static bool CollapsingHeader(string label, ImGuiTreeNodeFlags flags = 0) { Now.Text("fold", SettingsRecording.Split(label).Shown); return true; }

    public static bool Button(string label) => Now.Button(label);
    public static bool RadioButton(string label, bool active) => Now.Radio(label, active);
    public static bool Checkbox(string label, ref bool on)
    {
        if (!Now.Changed(Now.Control("check", label, on ? 1 : 0), out var to)) return false;
        on = to != 0;
        return true;
    }

    // The choices in one text, each ended by a zero.
    public static bool Combo(string label, ref int index, string choices) => Combo(label, ref index, choices.TrimEnd('\0').Split('\0'));
    public static bool Combo(string label, ref int index, string[] choices, int count) => Combo(label, ref index, choices[..count]);
    public static bool Combo(string label, ref int index, string[] choices)
    {
        var control = Now.Control("choice", label, index);
        foreach (var choice in choices) control.Add(SettingsRecording.Split(choice).Shown);
        if (!Now.Changed(control, out var to)) return false;
        index = (int)to;
        return true;
    }

    public static bool BeginCombo(string label, string shown) { Now.Open = Now.Control("choice", label, -1); return true; }
    public static void EndCombo() => Now.Open = null;
    public static bool Selectable(string label, bool selected = false, ImGuiSelectableFlags flags = 0)
        => Now.Select(Now.Open!, SettingsRecording.Split(label).Shown, selected, (flags & ImGuiSelectableFlags.Disabled) != 0);

    public static bool SliderInt(string label, ref int value, int min, int max) => Number(label, ref value, min, max);
    public static bool InputInt(string label, ref int value) => Number(label, ref value, null, null);
    public static bool SliderFloat(string label, ref float value, float min, float max, string format = "")
    {
        var control = Now.Control("number", label, value);
        (control.Min, control.Max, control.Step) = (min, max, 0.001);
        if (!Now.Changed(control, out var to)) return false;
        value = (float)to;
        return true;
    }

    private static bool Number(string label, ref int value, int? min, int? max)
    {
        var control = Now.Control("number", label, value);
        (control.Min, control.Max) = (min, max);
        if (!Now.Changed(control, out var to)) return false;
        value = (int)to;
        return true;
    }
}

// One line of a settings window: its label, and what stands beside it.
public sealed class SettingsRow
{
    public string? Label;
    public string? Tip;
    public readonly List<SettingsControl> Items = [];
}

public sealed class SettingsControl
{
    // choice, check, number, button; or only to read: text, dim (quieter), warn, fold (what follows it may be folded away).
    public required string Kind;
    public required string Key;
    public string Text = "";
    public string? Tip;
    public bool Disabled;
    // A choice's index, a check's 0 or 1.
    public double Value;
    public double? Min, Max;
    public double Step = 1;
    public readonly List<(string Name, string Key, bool Disabled, string? Tip)> Choices = [];

    public bool HasValue => Kind is "choice" or "check" or "number";

    public void Add(string name, bool disabled = false)
    {
        var key = SettingsRecording.Slug(name);
        if (key.Length == 0 || Choices.Any(c => c.Key == key)) key = $"{key}-{Choices.Count}".TrimStart('-');
        Choices.Add((name, key, disabled, null));
    }

    // The value as links and the browser's memory write it: words, so that a choice added later moves none of them.
    public string Written => Write(Value);
    public bool Is(double value) => Written == Write(value);
    public string Write(double value) => Kind switch
    {
        "choice" => value >= 0 && value < Choices.Count ? Choices[(int)value].Key : "",
        "check" => value != 0 ? "on" : "off",
        _ => value.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture),
    };

    // Null for what this control can't be set to.
    public double? Read(string text) => Kind switch
    {
        "choice" => Choices.FindIndex(c => c.Key == text) is >= 0 and var n ? n : null,
        "check" => text == "on" ? 1 : text == "off" ? 0 : null,
        "number" => double.TryParse(text, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var v)
            && double.IsFinite(v) && Math.Abs(v) < 1e9 && (Step < 1 || v == Math.Floor(v)) && !(v < Min) && !(v > Max) ? v : null,
        _ => null,
    };
}

public sealed class SettingsRecording(string? changeKey = null, double changeTo = 0)
{
    public readonly List<SettingsRow> Rows = [];
    public string Prefix = "";

    internal bool Table;
    internal int Column;
    internal readonly Stack<bool> Disabled = new();
    internal SettingsControl? Open;

    // Writes down what `draw` draws, after what is here already.
    public void Take(Action draw, bool locked = false)
    {
        ImGui.Now = this;
        Disabled.Push(locked);
        try { draw(); }
        finally
        {
            Disabled.Clear();
            Table = false;
            NextRow();
            ImGui.Now = new();
        }
    }

    private readonly HashSet<string> keys = [];
    private SettingsRow? row;
    private bool sameLine;
    private Action<string>? tip;

    internal void NextRow() { row = null; Column = 0; sameLine = false; }
    internal void SameLine() => sameLine = true;
    internal void Tip(string text) => tip?.Invoke(text);

    private SettingsRow Row()
    {
        if (row is null || !Table && !sameLine) Rows.Add(row = new SettingsRow());
        sameLine = false;
        return row;
    }

    internal void Text(string kind, string text)
    {
        var at = Row();
        if (kind == "text" && Table && Column == 0)
        {
            at.Label = text;
            tip = t => at.Tip = t;
            return;
        }
        Put(at, new SettingsControl { Kind = kind, Key = "", Text = text });
    }

    internal SettingsControl Control(string kind, string label, double value)
    {
        var at = Row();
        var (shown, id) = Split(label);
        var key = Unique(Slug(at.Label ?? "") is { Length: > 0 } named && at.Items.Count == 0 ? named : Slug(shown) is { Length: > 0 } own ? own : Slug(id));
        return Put(at, new SettingsControl { Kind = kind, Key = key, Text = shown, Value = value, Disabled = Disabled.Contains(true) });
    }

    private SettingsControl Put(SettingsRow at, SettingsControl control)
    {
        at.Items.Add(control);
        tip = t => control.Tip = t;
        return control;
    }

    private string Unique(string key)
    {
        var name = Prefix + key;
        for (var n = 2; !keys.Add(name); n++) name = $"{Prefix}{key}-{n}";
        return name;
    }

    internal bool Changed(SettingsControl control, out double to)
    {
        to = changeTo;
        return control.Key == changeKey;
    }

    internal bool Button(string label) => Changed(Control("button", label, 0), out _);

    // Radio buttons beside each other are one choice.
    internal bool Radio(string label, bool active)
    {
        var beside = row is { Items: [.., { Kind: "choice" } last] } && (sameLine || Table) && Open is null ? last : null;
        if (beside is null) (beside = Control("choice", label, -1)).Text = "";
        sameLine = false;
        return Select(beside, Split(label).Shown, active, Disabled.Contains(true));
    }

    internal bool Select(SettingsControl choice, string name, bool active, bool disabled)
    {
        var n = choice.Choices.Count;
        choice.Add(name, disabled);
        if (active) choice.Value = n;
        tip = t => choice.Choices[n] = choice.Choices[n] with { Tip = t };
        return Changed(choice, out var to) && to == n;
    }

    // "Shown##id": the id is only ImGui's.
    internal static (string Shown, string Id) Split(string label)
        => label.IndexOf("##", StringComparison.Ordinal) is >= 0 and var at ? (label[..at], label[at..].TrimStart('#')) : (label, "");

    public static string Slug(string text)
    {
        var slug = new StringBuilder();
        foreach (var c in text.ToLowerInvariant())
            if (char.IsAsciiLetterOrDigit(c)) slug.Append(c);
            else if (slug.Length > 0 && slug[^1] != '-') slug.Append('-');
        return slug.ToString().Trim('-');
    }
}
