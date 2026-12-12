using Lumina;
static class DebugCmd
{
    private static string Describe(object? v) => v switch
    {
        null => "null",
        string s => '"' + s + '"',
        Array a => $"[{a.Length}: {string.Join(" ", a.Cast<object?>().Take(6).Select(Describe))}{(a.Length > 6 ? " …" : "")}]",
        _ => v.ToString() ?? "",
    };

    public static void Run(GameData game, Options opts)
    {
        foreach (var path in opts.Positional)
        {
            var raw = game.GetFile(path);
            if (raw is null) { Console.WriteLine($"{path}: missing"); continue; }
            Console.WriteLine($"{path}: {raw.Data.Length} bytes");
            if (opts.Layers is not null) File.WriteAllBytes(Path.Combine(opts.Out, Path.GetFileName(path)), raw.Data);
            var d = raw.Data;
            if (opts.List)
            {
                var start = path.EndsWith(".sklb") ? BitConverter.ToInt32(d, 0x0C) : BitConverter.ToInt32(d, 0x12);
                var tf = new Tagfile(d, start);
                foreach (var o in tf.Objects.Take(40)) Console.WriteLine($"  {o.Class.Name}: {string.Join(", ", o.Fields.Select(f => f.Key + "=" + Describe(f.Value)))}");
                continue;
            }
            for (var row = 0; row < Math.Min(d.Length, 512); row += 32)
                Console.WriteLine($"  {row:X4}: {BitConverter.ToString(d, row, Math.Min(32, d.Length - row))}  {new string(d.Skip(row).Take(32).Select(b => b is >= 32 and < 127 ? (char)b : '.').ToArray())}");
        }
    }
}
