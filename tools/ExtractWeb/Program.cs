using System.Runtime.InteropServices.JavaScript;
using System.Text;
using Lumina;

// Entry points the page's extraction worker calls. The worker mounts the player's sqpack folder
// read-only at the path it passes, and collects what lands in the output folder.
public static partial class ExtractWeb
{
    public static void Main() => Console.SetOut(new LineWriter());

    [JSExport]
    public static string Run(string game, string dump, string output, string? filter)
    {
        try
        {
            var args = new List<string> { "--game", game, "--out", output, "dump", dump };
            if (!string.IsNullOrEmpty(filter)) args.AddRange(["--filter", filter]);
            var opts = Options.Parse([.. args]);
            Directory.CreateDirectory(opts.Out);
            var data = new GameData(opts.Game, new LuminaOptions { PanicOnSheetChecksumMismatch = false });
            FromDump.Run(data, opts);
            return "";
        }
        catch (Exception e) { return e.ToString(); }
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
