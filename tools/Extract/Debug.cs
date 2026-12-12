using Lumina;
using Lumina.Data.Files;
static class DebugCmd
{
    public static void Run(GameData game, Options opts)
    {
        var path = opts.Positional[0];
        var raw = game.GetFile(path);
        Console.WriteLine($"{path}: {raw?.Data.Length} bytes; header {BitConverter.ToString(raw!.Data, 0, 68)}");
        try { var mdl = game.GetFile<MdlFile>(path)!; Console.WriteLine($"version {mdl.FileHeader.Version} meshes {mdl.ModelHeader.MeshCount} lods {mdl.FileHeader.LodCount} bones {mdl.ModelHeader.BoneCount} bonetables {mdl.ModelHeader.BoneTableCount}"); new Lumina.Models.Models.Model(mdl); Console.WriteLine("model ok"); }
        catch (Exception e) { Console.WriteLine(e); }
    }
}
