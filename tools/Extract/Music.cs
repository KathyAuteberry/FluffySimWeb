using System.Text.Json;
using Lumina;

// The scenario music: BGM sheet rows → their .scd → Ogg Vorbis the browser plays.
static class Music
{
    public static void Run(GameData game, Options opts, IEnumerable<uint> ids)
    {
        var dir = Path.Combine(opts.Out, "bgm");
        Directory.CreateDirectory(dir);
        var manifestPath = Path.Combine(dir, "manifest.json");
        var manifest = File.Exists(manifestPath)
            ? JsonSerializer.Deserialize<Dictionary<string, Entry>>(File.ReadAllText(manifestPath)) ?? new()
            : new Dictionary<string, Entry>();
        var sheet = game.GetExcelSheet<Lumina.Excel.Sheets.BGM>()!;
        foreach (var id in ids)
        {
            if (sheet.GetRowOrDefault(id) is not { } row) { Console.WriteLine($"bgm {id}: no row"); continue; }
            var path = row.File.ToString();
            if (game.GetFile(path) is not { } scd) { Console.WriteLine($"bgm {id}: no file {path}"); continue; }
            var ogg = AnoMech.Core.Game.ScdOgg.Extract(scd.Data, out var error);
            if (ogg is null) { Console.WriteLine($"bgm {id}: {path}: {error}"); continue; }
            var file = $"{id}.ogg";
            File.WriteAllBytes(Path.Combine(dir, file), ogg);
            manifest[id.ToString()] = new(file, AnoMech.Core.Game.ScdOgg.SoundVolume(scd.Data), Mark(ogg, "LoopStart="), Mark(ogg, "LoopEnd="));
            Console.WriteLine($"bgm {id}: {path} → {file} ({ogg.Length / 1024} KiB)");
        }
        File.WriteAllText(manifestPath, JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }));
    }

    // A loop point in seconds: the game's Vorbis comments hold it in samples.
    private static double? Mark(byte[] ogg, string name)
    {
        var head = ogg.AsSpan(0, Math.Min(ogg.Length, 8192));
        var rate = head.IndexOf("\u0001vorbis"u8);
        var at = head.IndexOf(System.Text.Encoding.ASCII.GetBytes(name));
        if (rate < 0 || at < 0) return null;
        long samples = 0;
        for (var i = at + name.Length; i < head.Length && head[i] is >= (byte)'0' and <= (byte)'9'; i++) samples = samples * 10 + head[i] - '0';
        return (double)samples / BitConverter.ToInt32(ogg, rate + 12);
    }

    public sealed record Entry(string File, float Volume, double? LoopStart = null, double? LoopEnd = null);
}
