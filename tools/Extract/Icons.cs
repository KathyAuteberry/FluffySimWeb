using System.Text.Json;
using Lumina;
using Lumina.Data.Files;

static class Icons
{
    public static void Run(GameData game, Options opts)
    {
        var dir = Path.Combine(opts.Out, "icons");
        Directory.CreateDirectory(dir);
        var wanted = new SortedSet<uint>();
        foreach (var s in game.GetExcelSheet<Lumina.Excel.Sheets.Status>()!)
        {
            if (s.Icon == 0) continue;
            for (uint k = 0; k < Math.Max(1, (int)s.MaxStacks); k++) wanted.Add(s.Icon + k);
        }
        foreach (var job in game.GetExcelSheet<Lumina.Excel.Sheets.ClassJob>()!)
        {
            wanted.Add(62100 + job.RowId);
            wanted.Add(62000 + job.RowId);
        }
        // Waymarks (A-D, 1-4) and the party-list role icons.
        for (uint i = 61241; i <= 61248; i++) wanted.Add(i);
        // Party signs over heads, in Marker sheet order.
        var markers = new SortedDictionary<uint, object>();
        foreach (var m in game.GetExcelSheet<Lumina.Excel.Sheets.Marker>()!)
        {
            if (m.Icon == 0) continue;
            wanted.Add((uint)m.Icon);
            markers[m.RowId] = new { icon = m.Icon, name = m.Name.ToString() };
        }
        File.WriteAllText(Path.Combine(dir, "markers.json"), JsonSerializer.Serialize(markers));
        // The hotbar's buttons.
        var actions = new SortedDictionary<uint, uint>();
        foreach (var id in FluffySim.Web.Host.HotbarActions.AllIds) // an attack has the blank icon
            if (game.GetExcelSheet<Lumina.Excel.Sheets.Action>()!.GetRowOrDefault(id) is { Icon: not (0 or 405) } action) wanted.Add(actions[id] = action.Icon);
        File.WriteAllText(Path.Combine(dir, "actions.json"), JsonSerializer.Serialize(actions));
        var written = 0;
        foreach (var icon in wanted)
        {
            var target = Path.Combine(dir, $"{icon:D6}.png");
            if (File.Exists(target)) { written++; continue; }
            var folder = icon / 1000 * 1000;
            var tex = game.GetFile<TexFile>($"ui/icon/{folder:D6}/{icon:D6}_hr1.tex") ?? game.GetFile<TexFile>($"ui/icon/{folder:D6}/{icon:D6}.tex");
            if (tex is null) continue;
            File.WriteAllBytes(target, Png.FromBgra(tex.ImageData, tex.Header.Width, tex.Header.Height));
            written++;
        }
        File.WriteAllText(Path.Combine(dir, "manifest.json"), JsonSerializer.Serialize(new { count = written }));
        Console.WriteLine($"icons: {written} written to {dir}");
    }
}
