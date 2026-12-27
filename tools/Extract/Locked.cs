using System.Buffers.Binary;
using System.IO.Compression;
using Lumina;
using Lumina.Data;
using Lumina.Data.Structs;

// Files the install holds without their beginning. Such an archive entry is marked empty; its body is the file
// zlib-compressed, with 64 bytes of filler for a start. The game's server sends the real first 64 bytes (zlib's
// short header and the first of the compressed data) to every client entering the duty. Below are the ones for
// Dancing Mad's last Kefka (BNpcBase 19511, m1005), as FluffySim's DmuReplayData.cs has them. All the rest comes
// from the visitor's own install and is joined in memory; nothing is written to the game's folder.
static class Locked
{
    private const int StartLength = 64;

    private static readonly Dictionary<string, string> Starts = new()
    {
        ["chara/monster/m1005/obj/body/b0001/model/m1005b0001.mdl"] = "eNrsvQdUFEu799uAwGRyFDFHDIMYmaqZx5zFnBUBE2JAFLOCCirmiAqYFTOgmOkaMGJWDBuz24w5R1RuTw90YQ==",
        ["chara/monster/m1005/obj/body/b0001/texture/v01_m1005b0001_base.tex"] = "eNrsvQ1YVOed938cxJChKfbJJqH57787JmJmBiNM3+K4aXBofBlsd2F0QI9GFKvCkLQGzMZClBESXyDb7K6ydQ==",
        ["chara/monster/m1005/obj/body/b0001/texture/v01_m1005b0001_norm.tex"] = "eNrsvQ98W8WV6H9RlpbI6+b9tkv7Pm13h8KmEBnHu21D9vFvsvS3r11of2RLFKeO40ljZx+1lJJacmt05YwiKQ==",
        ["chara/monster/m1005/obj/body/b0001/texture/v01_m1005b0001_mask.tex"] = "eNrsvQtwHMeZJlhoijLZMIezE8v17MWui3rwocZQiLtY2bcejwp6+xE7y5hRsTk0hYIoidZg5m4U3tOIhkasEg==",
        ["chara/monster/m1005/obj/body/b0001/texture/v01_m1005b0001_id.tex"] = "eNrsnQ18HFW5/89MtklmaZtNQKiW2qFsaYsgqBAvoGQLEXcq0Iq6l3vxpS8YQEmDeK16tSQELyR4sdsl8kF5KQ==",
    };

    // Any game file. Null, like a missing one, when a start doesn't fit what the install has: a patch replaced it.
    public static T? File<T>(GameData game, string path) where T : FileResource
    {
        if (!Starts.ContainsKey(path) || Entry(game, path) is not { } at) return game.GetFile<T>(path);
        // A model whose textures no longer fit isn't shown at all, rather than bare.
        if (path.EndsWith(".mdl") && Starts.Keys.Where(other => other != path && Path.GetDirectoryName(Path.GetDirectoryName(other)) == Path.GetDirectoryName(Path.GetDirectoryName(path)))
                .Any(other => Entry(game, other) is { } o && Join(o, Starts[other]) is null)) return Refuse<T>(path);
        return Join(at, Starts[path]) is { } data ? Read<T>(data) : Refuse<T>(path);
    }

    private static T? Refuse<T>(string path) where T : FileResource { Console.WriteLine($"  {path}: the first 64 bytes kept for it don't fit this version of the game"); return null; }

    // Where the entry is, if it is one marked empty.
    private static (FileInfo Dat, long Offset)? Entry(GameData game, string path)
    {
        var hash = GameData.ParseFilePath(path).IndexHash;
        foreach (var category in game.Repositories.Values.SelectMany(r => r.Categories.Values).SelectMany(c => c))
        {
            if (category.IndexHashTableEntries?.TryGetValue(hash, out var entry) != true) continue;
            var dat = category.DatFiles[entry.DataFileId];
            return dat.GetFileMetadata(entry.Offset).Type == FileType.Empty ? (dat.File, entry.Offset) : null;
        }
        return null;
    }

    // The whole file, or null unless it unpacks to the length the archive gives and to zlib's own checksum.
    private static byte[]? Join((FileInfo Dat, long Offset) at, string start)
    {
        try
        {
            using var dat = at.Dat.Open(FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            dat.Position = at.Offset;
            var info = new byte[20];
            dat.ReadExactly(info);
            int infoLength = BinaryPrimitives.ReadInt32LittleEndian(info), length = BinaryPrimitives.ReadInt32LittleEndian(info.AsSpan(8)), blocks = BinaryPrimitives.ReadInt32LittleEndian(info.AsSpan(16));
            if (length is <= 0 or > 1 << 26 || blocks is <= 0 or > 1 << 19) return null;
            var packed = new byte[blocks * 128];
            dat.Position = at.Offset + infoLength;
            dat.ReadExactly(packed);
            Convert.FromBase64String(start).CopyTo(packed, 0);
            var data = new byte[length];
            using var stream = new MemoryStream(packed);
            using var unpacked = new ZLibStream(stream, CompressionMode.Decompress);
            unpacked.ReadExactly(data);
            // .NET doesn't always check the sum at the stream's end, so it is compared here; padding follows it.
            return unpacked.ReadByte() < 0 && packed.AsSpan(Math.Max(0, packed.Length - 128 - StartLength)).IndexOf(Checksum(data)) >= 0 ? data : null;
        }
        catch (Exception e) when (e is InvalidDataException or IOException) { return null; }
    }

    private static byte[] Checksum(byte[] data)
    {
        uint a = 1, b = 0;
        foreach (var x in data) { a = (a + x) % 65521; b = (b + a) % 65521; }
        var sum = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(sum, b << 16 | a);
        return sum;
    }

    // Lumina only reads files out of archives, so it gets one in memory: an entry of plain, unpacked blocks.
    private static T Read<T>(byte[] data) where T : FileResource
    {
        const int Most = 16000, Head = 16;
        var count = (data.Length + Most - 1) / Most;
        var infoLength = (24 + count * 8 + 127) / 128 * 128;
        using var memory = new MemoryStream();
        using var w = new BinaryWriter(memory);
        foreach (var n in (int[])[infoLength, (int)FileType.Standard, data.Length, 0, 0, count]) w.Write(n);
        for (var i = 0; i < count; i++) { w.Write(i * (Head + Most)); w.Write((ushort)0); w.Write((ushort)0); }
        w.Write(new byte[infoLength - memory.Position]);
        for (var i = 0; i < count; i++)
        {
            var part = data.AsSpan(i * Most, Math.Min(Most, data.Length - i * Most));
            // 32000 in place of a packed length marks a block that isn't packed.
            foreach (var n in (int[])[Head, 0, 32000, part.Length]) w.Write(n);
            w.Write(part);
        }
        w.Flush();
        using var archive = new SqPackStream(memory, PlatformId.Win32);
        return archive.ReadFile<T>(0);
    }
}
