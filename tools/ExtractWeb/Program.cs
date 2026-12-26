using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using Lumina;

// Entry points the page's extraction worker calls. The worker mounts the player's sqpack folder read-only,
// opens it once, and then has one item made after another, collecting each one's files from its output folder.
public static partial class ExtractWeb
{
    private static GameData? data;
    private static Options? opts;
    private static Recipe? recipe;

    public static void Main() => Console.SetOut(new LineWriter());

    // Returns what went wrong, or nothing.
    [JSExport]
    public static string Open(string sqpack, string recipeJson)
    {
        try
        {
            opts = new Options { Game = sqpack };
            recipe = JsonSerializer.Deserialize<Recipe>(recipeJson, FromDump.Json)!;
            data = new GameData(sqpack, new LuminaOptions { PanicOnSheetChecksumMismatch = false });
            return "";
        }
        catch (Exception e) { return e.ToString(); }
    }

    // Returns { lines } or { error }.
    [JSExport]
    public static string Make(string item, string output)
    {
        try
        {
            Directory.CreateDirectory(output);
            opts!.Out = output;
            return JsonSerializer.Serialize(new { lines = Items.Make(data!, opts, recipe!, item).Lines });
        }
        catch (Exception e) { return JsonSerializer.Serialize(new { error = e.ToString() }); }
    }

    [JSImport("log", "extract")]
    internal static partial void Log(string line);

    private sealed class LineWriter : TextWriter
    {
        private readonly StringBuilder line = new();
        public override Encoding Encoding => Encoding.UTF8;
        public override void Write(char value)
        {
            if (value == '\n') { Log(line.ToString()); line.Clear(); }
            else if (value != '\r') line.Append(value);
        }
    }
}
