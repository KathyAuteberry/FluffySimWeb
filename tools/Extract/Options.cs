using System.Numerics;

sealed class Options
{
    public string Game = Environment.GetEnvironmentVariable("FFXIV_SQPACK")
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local/share/dev.goats.xivlauncher/ffxiv/game/sqpack");
    public string Out = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../web/public/assets"));
    public string Command = "";
    public List<string> Positional = [];
    public Vector2[] Centers = [];
    public float Radius = 60f;
    public HashSet<string>? Layers;
    public HashSet<string> SkipLayers = [];
    public bool List;
    public int MaxTexture = 1024;
    public string? Filter;
    public List<uint> Actions = [];
    // Per battle NPC, the actions of the scenarios it is in; without it, each gets all of Actions.
    public Dictionary<uint, SortedSet<uint>>? ActionsOf;
    // Per battle NPC, the ActionTimeline rows its scenarios play by number.
    public Dictionary<uint, SortedSet<uint>>? TimelinesOf;

    public Options With(string positional, Vector2[]? centers = null, float? radius = null)
    {
        var o = (Options)MemberwiseClone();
        o.Positional = [positional];
        o.Centers = centers ?? Centers;
        o.Radius = radius ?? Radius;
        return o;
    }

    public static Options Parse(string[] args)
    {
        var o = new Options();
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--game": o.Game = args[++i]; break;
                case "--out": o.Out = Path.GetFullPath(args[++i]); break;
                case "--center": var c = args[++i].Split(',').Select(float.Parse).ToArray(); o.Centers = [.. o.Centers, new(c[0], c[1])]; break;
                case "--radius": o.Radius = float.Parse(args[++i]); break;
                case "--layers": o.Layers = args[++i].Split(',').ToHashSet(); break;
                case "--skip-layers": o.SkipLayers = args[++i].Split(',').ToHashSet(); break;
                case "--max-texture": o.MaxTexture = int.Parse(args[++i]); break;
                case "--list": o.List = true; break;
                case "--filter": o.Filter = args[++i]; break;
                default: if (o.Command == "") o.Command = args[i]; else o.Positional.Add(args[i]); break;
            }
        }
        return o;
    }
}
