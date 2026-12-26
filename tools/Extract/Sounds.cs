using System.Buffers.Binary;
using System.Text;
using System.Text.Json;
using Lumina;

// The sounds action timelines and effects start: each .scd's first sound as a .wav, still packed as the game packs
// it (Microsoft ADPCM; the page unpacks it). Writes sounds/manifest.json: .scd → file and volume.
static class Sounds
{
    public sealed record Entry(string File, float Volume);

    private const uint OggVorbis = 0x06, MsAdpcm = 0x0C;

    public static void One(GameData game, string path, Options opts)
    {
        if (game.GetFile(path)?.Data is not { } scd) { Console.WriteLine($"  sound missing {path}"); return; }
        try
        {
            var (data, extension) = Unpack(scd);
            if (data is null) { Console.WriteLine($"  sound {path}: {extension}"); return; }
            var file = path["sound/".Length..].Replace(".scd", extension).ToLowerInvariant();
            var target = Path.Combine(opts.Out, "sounds", file);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.WriteAllBytes(target, data);
            Items.Line("sounds/manifest.json", path, new Entry(file, AnoMech.Core.Game.ScdOgg.SoundVolume(scd)));
        }
        catch (ArgumentOutOfRangeException) { Console.WriteLine($"  sound {path}: truncated"); }
    }

    // UNVERIFIED: a file with several sounds, or several takes of one, plays its first; every one looked at had one.
    private static (byte[]? Data, string Extension) Unpack(byte[] d)
    {
        int I(int at) => BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at));
        var tables = BinaryPrimitives.ReadUInt16LittleEndian(d.AsSpan(0x0E));
        var entry = I(I(tables + 0x0C));
        int size = I(entry), info = I(entry + 0x18), aux = I(entry + 0x1C) & 0xFF;
        var codec = (uint)I(entry + 0x0C);
        if (codec == OggVorbis) return (AnoMech.Core.Game.ScdOgg.Extract(d, out var error), error.Length > 0 ? error : ".ogg");
        if (codec != MsAdpcm) return (null, $"codec 0x{codec:X} not read");
        // The format block follows the optional marks; `info` counts both.
        var format = entry + 0x20;
        for (var i = 0; i < aux; i++) format += I(format + 4);
        var start = entry + 0x20 + info;
        var length = start - format;
        using var wav = new MemoryStream();
        using var w = new BinaryWriter(wav);
        w.Write("RIFF"u8); w.Write(4 + 8 + length + 8 + size); w.Write("WAVE"u8);
        w.Write("fmt "u8); w.Write(length); w.Write(d.AsSpan(format, length));
        w.Write("data"u8); w.Write(size); w.Write(d.AsSpan(start, size));
        return (wav.ToArray(), ".wav");
    }
}
