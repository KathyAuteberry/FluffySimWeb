using System.Numerics;
using Lumina;
using Lumina.Data.Files;
using Lumina.Data.Parsing.Layer;
using Lumina.Models.Models;
using static Lumina.Data.Parsing.Layer.LayerCommon;

// A territory's static scenery (terrain plates plus the bg layout's models and shared groups)
// near the arena, as one .glb.
static class Arena
{
    private sealed record Placed(string Mdl, Matrix4x4 World, string Layer, uint Group = 0, uint Sub = 0, LightInfo? Light = null, int[]? Motions = null);

    // A layout light: its colour as stored (0..255) and the HDR intensity that scales it, a spot's
    // full cone in degrees, and how fast it falls off.
    private sealed record LightInfo(string Type, float[] Color, float Intensity, float Cone, float Range, float Attenuation);

    // Returns the layout's effects, for the VFX extraction.
    public static IReadOnlyList<string> Run(GameData game, Options opts, bool statesOnly = false)
    {
        var territory = uint.Parse(opts.Positional[0]);
        var row = game.GetExcelSheet<Lumina.Excel.Sheets.TerritoryType>()!.GetRow(territory);
        var bg = row.Bg.ExtractText();
        var bgRoot = "bg/" + bg[..bg.IndexOf("/level/", StringComparison.Ordinal)];
        Console.WriteLine($"territory {territory}: {bgRoot}");
        var placed = new List<Placed>();
        motions = [];

        if (game.GetFile<TeraFile>($"{bgRoot}/bgplate/terrain.tera") is { } tera)
        {
            for (var i = 0; i < tera.PlateCount; i++)
            {
                var p = tera.GetPlatePosition(i);
                placed.Add(new($"{bgRoot}/bgplate/{i:D4}.mdl", Matrix4x4.CreateTranslation(p.X, 0, p.Y), "terrain"));
            }
        }

        var groups = new Dictionary<uint, string>();
        var weathered = new SortedDictionary<uint, SortedSet<uint>>();
        var weathers = new SortedSet<uint>();
        string? ambient = null;
        foreach (var lgbName in new[] { "bg", "planmap", "planevent", "planlive", "vfx" })
        {
            var lgb = game.GetFile<LgbFile>($"{bgRoot}/level/{lgbName}.lgb");
            if (lgb is null) continue;
            foreach (var layer in lgb.Layers)
            {
                var key = $"{lgbName}:{layer.LayerId}:{layer.Name}";
                Env.Follow(game, layer, weathered, weathers);
                foreach (var obj in layer.InstanceObjects) if (obj.Object is SharedGroupInstanceObject sg) groups[obj.InstanceId] = sg.AssetPath;
                foreach (var obj in layer.InstanceObjects) if (obj.Object is EnvLocationInstanceObject place) ambient ??= place.SHAmbientLightAssetPath;
                var before = placed.Count;
                foreach (var obj in layer.InstanceObjects) Collect(game, obj, Matrix4x4.Identity, key, placed, 0, obj.InstanceId, 0);
                if (opts.List && placed.Count > before)
                    Console.WriteLine($"  layer {key} festival={layer.FestivalID}/{layer.FestivalPhaseID} temporary={layer.IsTemporary} housing={layer.IsHousing} bush={layer.IsBushLayer} sets={string.Join(',', layer.LayerSetReferences.Select(r => r.LayerSetId))}: {placed.Count - before} models");
            }
        }

        var dir = Path.Combine(opts.Out, "territory", territory.ToString());
        if (!opts.List) { Directory.CreateDirectory(dir); WriteMapEffects(game, groups, dir); }
        if (statesOnly) return [];

        var reach = new Dictionary<string, (Vector3 Min, Vector3 Max)?>();
        var selected = placed.Where(p =>
        {
            if (opts.Layers is { } only && p.Layer != "terrain" && !only.Any(l => p.Layer.Contains(l))) return false;
            if (opts.SkipLayers.Any(l => p.Layer.Contains(l))) return false;
            if (opts.Centers.Length == 0) return true;
            var pos = new Vector2(p.World.M41, p.World.M43);
            return p.Layer == "terrain" || IsBackdrop(p.Mdl) || opts.Centers.Any(c => Vector2.Distance(pos, c) <= opts.Radius) || LooksLarge(game, p, opts.Centers, reach);
        }).ToList();
        Console.WriteLine($"{placed.Count} model placements, {selected.Count} selected");
        if (opts.List) return [];

        var glb = new Glb();
        var meshCache = new Dictionary<string, int?>();
        var textureCache = new Dictionary<string, byte[]?>();
        var n = 0;
        foreach (var p in selected.Where(p => p.Mdl.EndsWith(".mdl")))
        {
            if (!meshCache.TryGetValue(p.Mdl, out var mesh))
            {
                meshCache[p.Mdl] = mesh = MeshExport.Build(game, glb, p.Mdl, 0, textureCache, opts.MaxTexture);
                if (mesh is null) Console.WriteLine($"  no mesh: {p.Mdl}");
            }
            if (mesh is { } m) { glb.Node($"{p.Layer}|{Path.GetFileNameWithoutExtension(p.Mdl)}|{p.Group}|{p.Sub}{(p.Motions is { } moves ? "|" + string.Join('_', moves) : "")}", m, p.World); n++; }
        }
        // What the weather shows, and how it lights the arena.
        var looks = Env.Looks(game, $"bg/{bg}.lvb", ambient);
        foreach (var sky in looks.Values.Select(l => l.Sky).Where(s => s != 0).Distinct())
            if (game.GetFile<TexFile>($"bgcommon/nature/sky/texture/sky_{sky:D3}.tex") is { } picture)
                File.WriteAllBytes(Path.Combine(dir, $"sky-{sky}.png"), Png.FromBgra(picture.ImageData, picture.Header.Width, picture.Header.Height));
        // Their pictures: red how much light a place gets (the blue of a surface direction), green how much cloud there is.
        foreach (var (kind, number) in looks.Values.Select(l => l.Clouds).OfType<Env.Cloud>().SelectMany(c => new[] { ("cloud", c.Above), ("cloudside", c.Around) }).Where(c => c.Item2 != 0).Distinct())
            if (game.GetFile<TexFile>($"bgcommon/nature/cloud/texture/{kind}_{number:D3}.tex") is { } picture)
            {
                var all = picture.ImageData.ToArray();
                for (var at = 0; at < all.Length; at += 4) (all[at], all[at + 1], all[at + 2], all[at + 3]) = (0, all[at + 3], all[at], 255);
                File.WriteAllBytes(Path.Combine(dir, $"{kind}-{number}.png"), Png.FromBgra(all, picture.Header.Width, picture.Header.Height));
            }
        File.WriteAllText(Path.Combine(dir, "weather.json"), System.Text.Json.JsonSerializer.Serialize(new { weathers, shown = weathered, looks }, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase }));
        // The endless motions of its pieces: a model's fifth name field lists its own, innermost first.
        File.WriteAllText(Path.Combine(dir, "motions.json"), System.Text.Json.JsonSerializer.Serialize(motions, new System.Text.Json.JsonSerializerOptions { PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase }));
        // Scenery effects (crystals, spinning blades, glows) placed like the models, under the same
        // layer and shared-group names, so the page shows each with the piece it belongs to.
        var effects = selected.Where(p => p.Mdl.EndsWith(".avfx")).ToList();
        File.WriteAllText(Path.Combine(dir, "effects.json"), System.Text.Json.JsonSerializer.Serialize(effects.Select(p =>
        {
            Matrix4x4.Decompose(p.World, out var scale, out var rotation, out var position);
            return new
            {
                name = $"{p.Layer}|{Path.GetFileNameWithoutExtension(p.Mdl)}|{p.Group}|{p.Sub}", path = p.Mdl,
                position = new[] { position.X, position.Y, position.Z }, rotation = new[] { rotation.X, rotation.Y, rotation.Z, rotation.W },
                scale = new[] { scale.X, scale.Y, scale.Z },
            };
        })));
        // Layout lights, named like the models so the page switches each with its piece. The beam
        // of a spot runs along its local +Z.
        var lights = selected.Where(p => p.Light is not null).ToList();
        File.WriteAllText(Path.Combine(dir, "lights.json"), System.Text.Json.JsonSerializer.Serialize(lights.Select(p =>
        {
            var aim = Vector3.Normalize(Vector3.TransformNormal(Vector3.UnitZ, p.World));
            var l = p.Light!;
            return new
            {
                name = $"{p.Layer}|{Path.GetFileNameWithoutExtension(p.Mdl)}|{p.Group}|{p.Sub}", type = l.Type,
                position = new[] { p.World.M41, p.World.M42, p.World.M43 }, direction = new[] { aim.X, aim.Y, aim.Z },
                color = l.Color, intensity = l.Intensity, cone = l.Cone, range = l.Range, attenuation = l.Attenuation,
            };
        })));
        Console.WriteLine($"arena: {lights.Count} lights");
        var size = glb.Save(Path.Combine(dir, "arena.glb"));
        Console.WriteLine($"arena: {effects.Count} effects");
        Console.WriteLine($"arena: {n} nodes, {meshCache.Count(c => c.Value != null)} meshes, {size / 1024 / 1024} MiB → {dir}/arena.glb");
        return effects.Select(p => p.Mdl).Distinct().ToList();
    }

    // Light shafts and fog planes make up the background, so they stand far outside the arena.
    private static bool IsBackdrop(string model) => System.Text.RegularExpressions.Regex.IsMatch(model, @"_(lsf|vfog|vfg)\d*\.mdl$");

    // UNVERIFIED as a limit, our own: scenery outside the radius is kept when it looks this large from an arena's
    // centre, as its radius over its distance (0.05 is 6 degrees across). The game draws all of it.
    private const float LargeFromArena = 0.05f;

    private static bool LooksLarge(GameData game, Placed p, Vector2[] centers, Dictionary<string, (Vector3 Min, Vector3 Max)?> reach)
    {
        // The page draws a cloud's soft edges solid.
        if (!p.Mdl.EndsWith(".mdl") || System.Text.RegularExpressions.Regex.IsMatch(p.Mdl, @"_clo\d+\.mdl$")) return false;
        if (!reach.TryGetValue(p.Mdl, out var box))
            reach[p.Mdl] = box = game.GetFile<MdlFile>(p.Mdl)?.BoundingBoxes is { } b ? (new(b.Min[0], b.Min[1], b.Min[2]), new(b.Max[0], b.Max[1], b.Max[2])) : null;
        if (box is not { } found) return false;
        var middle = Vector3.Transform((found.Min + found.Max) / 2, p.World);
        var radius = Vector3.TransformNormal((found.Max - found.Min) / 2, p.World).Length();
        return centers.Any(c => radius >= LargeFromArena * Vector3.Distance(middle, new(c.X, 0, c.Y)));
    }

    private static List<GroupMotion> motions = [];

    private static float[] Elements(Matrix4x4 m) => [m.M11, m.M12, m.M13, m.M14, m.M21, m.M22, m.M23, m.M24, m.M31, m.M32, m.M33, m.M34, m.M41, m.M42, m.M43, m.M44];

    private static InstanceObject Moved(InstanceObject o, Lumina.Data.Parsing.Common.Transformation place)
    {
        o.Transform = place;
        return o;
    }

    // UNVERIFIED as a rule: The Omega Protocol's galaxies, turning groups inside a tilted one, stand in the game as if
    // the tilt were applied twice, with the group's own turn between. This order fits them to a few degrees.
    private static Matrix4x4 TiltedTwice(Lumina.Data.Parsing.Common.Transformation own, Matrix4x4 parent)
    {
        if (!Matrix4x4.Decompose(parent, out _, out var tilt, out _) || Vector3.Transform(Vector3.UnitY, tilt).Y > 0.999f) return parent;
        if (!Matrix4x4.Decompose(ToMatrix(own), out _, out var turn, out _)) return parent;
        return Matrix4x4.CreateFromQuaternion(turn) * Matrix4x4.CreateFromQuaternion(tilt) * Matrix4x4.CreateFromQuaternion(Quaternion.Inverse(turn)) * parent;
    }

    // sub: the object's place inside its top-level shared group as the client numbers it (an arena
    // snapshot's SubId), one byte of SGB instance id per nesting level, outermost first. An object outside any
    // shared group carries its own instance id there.
    private static void Collect(GameData game, InstanceObject obj, Matrix4x4 parent, string layer, List<Placed> placed, int depth, uint group, uint sub, int[]? moves = null)
    {
        var world = ToMatrix(obj.Transform) * parent;
        switch (obj.Object)
        {
            case BGInstanceObject bgObj when bgObj.AssetPath.EndsWith(".mdl"):
                placed.Add(new(bgObj.AssetPath, world, layer, depth == 0 ? 0 : group, depth == 0 ? obj.InstanceId : sub, Motions: moves));
                break;
            case LightInstanceObject light:
                var c = light.DiffuseColorHDRI;
                placed.Add(new($"light{obj.InstanceId}.light", world, layer, depth == 0 ? 0 : group, depth == 0 ? obj.InstanceId : sub,
                    new(light.LightType.ToString(), [c.Red, c.Green, c.Blue], c.Intensity, light.ConeDegree, light.RangeRate, light.Attenuation)));
                break;
            case VFXInstanceObject vfx when vfx.AssetPath.EndsWith(".avfx"):
                placed.Add(new(vfx.AssetPath, world, layer, depth == 0 ? 0 : group, depth == 0 ? obj.InstanceId : sub));
                break;
            case SharedGroupInstanceObject sg when depth < 6:
                var sgb = game.GetFile<SgbFile>(sg.AssetPath);
                if (sgb is null) break;
                var places = MapStates.Places(sgb.Data);
                var turns = GroupMotion.Of(sgb.Data);
                foreach (var layerGroup in sgb.LayerGroups)
                foreach (var l in layerGroup.Layers)
                foreach (var child in l.InstanceObjects)
                {
                    var o = places.TryGetValue(child.InstanceId, out var place) ? Moved(child, place) : child;
                    var with = moves;
                    var under = world;
                    if (turns.TryGetValue(child.InstanceId, out var turn))
                    {
                        if (turn.Turn.On && child.Object is SharedGroupInstanceObject) under = TiltedTwice(o.Transform, world);
                        motions.Add(turn with { Frame = Elements(ToMatrix(o.Transform) * under) });
                        with = [motions.Count - 1, .. moves ?? []];
                    }
                    Collect(game, o, under, layer, placed, depth + 1, group, depth < 4 ? sub | (child.InstanceId & 0xFF) << (8 * (3 - depth)) : sub, with);
                }
                break;
        }
    }

    // The content director's map-effect slots are ContentDirectorManagedSG subrows, each naming a
    // shared group of the layout; the row is the one whose groups this territory holds.
    private static void WriteMapEffects(GameData game, Dictionary<uint, string> groups, string dir)
    {
        var best = game.GetSubrowExcelSheet<Lumina.Excel.Sheets.ContentDirectorManagedSG>()!
            .Select(row => (Row: row.RowId, Slots: row.Select(s => (Slot: (int)s.SubrowId, LayoutId: (uint)s.LayoutId)).ToList()))
            .Select(r => (r.Row, r.Slots, Hits: r.Slots.Count(s => groups.ContainsKey(s.LayoutId))))
            .MaxBy(r => r.Hits);
        // Without any, the lists are written empty: the page asks for them in every arena.
        if (best.Hits == 0) { Console.WriteLine("map effects: no ContentDirectorManagedSG row matches"); best = (0, [], 0); }
        var slots = best.Slots.Where(s => s.LayoutId != 0).ToDictionary(s => s.Slot.ToString(), s => s.LayoutId);
        File.WriteAllText(Path.Combine(dir, "mapeffects.json"), System.Text.Json.JsonSerializer.Serialize(new { row = best.Row, slots }));
        var states = slots.Values.Where(groups.ContainsKey).Distinct().ToDictionary(g => g.ToString(), g => MapStates.Of(game, groups[g]));
        File.WriteAllText(Path.Combine(dir, "mapstates.json"), System.Text.Json.JsonSerializer.Serialize(states));
        var plays = slots.Values.Where(groups.ContainsKey).Distinct().Select(g => (Group: g, Plays: MapStates.Plays(game, groups[g]))).Where(p => p.Plays.Values.Any(v => v.Faded > 0 || v.Do.Count > 0)).ToDictionary(p => p.Group.ToString(), p => p.Plays);
        File.WriteAllText(Path.Combine(dir, "mapplays.json"), System.Text.Json.JsonSerializer.Serialize(plays));
        Console.WriteLine($"map effects: ContentDirectorManagedSG row {best.Row}, {best.Hits}/{slots.Count} slots found in the layout");
    }

    // Layout rotations are Euler radians applied X, then Y, then Z.
    private static Matrix4x4 ToMatrix(Lumina.Data.Parsing.Common.Transformation t)
        => Matrix4x4.CreateScale(t.Scale.X, t.Scale.Y, t.Scale.Z)
           * Matrix4x4.CreateRotationX(t.Rotation.X) * Matrix4x4.CreateRotationY(t.Rotation.Y) * Matrix4x4.CreateRotationZ(t.Rotation.Z)
           * Matrix4x4.CreateTranslation(t.Translation.X, t.Translation.Y, t.Translation.Z);

}
