using System.Numerics;
using System.Text;
using System.Text.Json.Nodes;

// A small glTF 2.0 binary writer: meshes of indexed triangles with position, normal, uv and
// vertex colour, PNG base-colour textures, and a flat list of instanced nodes.
sealed class Glb
{
    // Kept in pieces and written straight to the file: an arena is 180 MB, and the browser's extractor
    // ran out of memory holding whole copies of it.
    private readonly List<byte[]> bin = [];
    private int binLength;
    private readonly JsonArray bufferViews = [], accessors = [], meshes = [], nodes = [], materials = [], textures = [], images = [];
    private readonly JsonArray skins = [], animations = [];
    private readonly Dictionary<string, int> materialIndex = new();
    private readonly HashSet<int> childNodes = new();

    private void Append(byte[] data) { bin.Add(data); binLength += data.Length; }
    private void Pad() { if (binLength % 4 != 0) Append(new byte[4 - binLength % 4]); }

    // Keeps the array itself, not a copy.
    private int View(byte[] data, int? target = null)
    {
        Pad();
        var offset = binLength;
        Append(data);
        var view = new JsonObject { ["buffer"] = 0, ["byteOffset"] = offset, ["byteLength"] = data.Length };
        if (target is { } t) view["target"] = t;
        bufferViews.Add(view);
        return bufferViews.Count - 1;
    }

    private int Accessor(int view, int componentType, int count, string type, JsonArray? min = null, JsonArray? max = null, bool normalized = false)
    {
        var a = new JsonObject { ["bufferView"] = view, ["componentType"] = componentType, ["count"] = count, ["type"] = type };
        if (min is not null) a["min"] = min;
        if (max is not null) a["max"] = max;
        if (normalized) a["normalized"] = true;
        accessors.Add(a);
        return accessors.Count - 1;
    }

    public int Material(string key, byte[]? png, bool alphaMask, Vector4? factor = null, string? shader = null,
        IReadOnlyDictionary<string, float[]>? constants = null, byte[]? mask = null, byte[]? second = null, byte[]? normal = null, bool oneSided = false)
    {
        if (materialIndex.TryGetValue(key, out var existing)) return existing;
        var pbr = new JsonObject { ["metallicFactor"] = 0.0, ["roughnessFactor"] = 0.9 };
        if (factor is { } f) pbr["baseColorFactor"] = new JsonArray(f.X, f.Y, f.Z, f.W);
        if (png is not null)
        {
            var view = View(png);
            images.Add(new JsonObject { ["bufferView"] = view, ["mimeType"] = "image/png" });
            textures.Add(new JsonObject { ["source"] = images.Count - 1 });
            pbr["baseColorTexture"] = new JsonObject { ["index"] = textures.Count - 1 };
        }
        var m = new JsonObject { ["name"] = key, ["pbrMetallicRoughness"] = pbr, ["doubleSided"] = !oneSided };
        if (alphaMask) { m["alphaMode"] = "MASK"; m["alphaCutoff"] = 0.5; }
        // Carried as the emissive texture so it loads without a custom extension; the page knows
        // a light shaft's emissive texture is its mask.
        if (mask is not null)
        {
            images.Add(new JsonObject { ["bufferView"] = View(mask), ["mimeType"] = "image/png" });
            textures.Add(new JsonObject { ["source"] = images.Count - 1 });
            m["emissiveTexture"] = new JsonObject { ["index"] = textures.Count - 1 };
            m["emissiveFactor"] = new JsonArray(1.0, 1.0, 1.0);
        }
        // A layered material's second texture, likewise in a slot the page does not otherwise use.
        if (second is not null)
        {
            images.Add(new JsonObject { ["bufferView"] = View(second), ["mimeType"] = "image/png" });
            textures.Add(new JsonObject { ["source"] = images.Count - 1 });
            m["occlusionTexture"] = new JsonObject { ["index"] = textures.Count - 1 };
        }
        if (normal is not null)
        {
            images.Add(new JsonObject { ["bufferView"] = View(normal), ["mimeType"] = "image/png" });
            textures.Add(new JsonObject { ["source"] = images.Count - 1 });
            m["normalTexture"] = new JsonObject { ["index"] = textures.Count - 1 };
        }
        if (shader is not null)
        {
            var extras = new JsonObject { ["shader"] = shader };
            foreach (var (name, values) in constants ?? new Dictionary<string, float[]>())
                extras[name] = new JsonArray(values.Select(v => (JsonNode)v).ToArray());
            m["extras"] = extras;
        }
        materials.Add(m);
        return materialIndex[key] = materials.Count - 1;
    }

    public sealed record Primitive(Vector3[] Positions, Vector3[] Normals, Vector2[] Uvs, Vector4[]? Colors, uint[] Indices, int Material,
        ushort[]? Joints = null, float[]? Weights = null, Vector2[]? Uvs2 = null, float[]? Blend = null, byte[]? Paint = null);

    public int Mesh(string name, IReadOnlyList<Primitive> primitives)
    {
        var prims = new JsonArray();
        foreach (var p in primitives)
        {
            var min = new Vector3(float.MaxValue); var max = new Vector3(float.MinValue);
            foreach (var v in p.Positions) { min = Vector3.Min(min, v); max = Vector3.Max(max, v); }
            var attributes = new JsonObject
            {
                ["POSITION"] = Accessor(View(Bytes(p.Positions), 34962), 5126, p.Positions.Length, "VEC3", new JsonArray(min.X, min.Y, min.Z), new JsonArray(max.X, max.Y, max.Z)),
                ["NORMAL"] = Accessor(View(Bytes(p.Normals), 34962), 5126, p.Normals.Length, "VEC3"),
                ["TEXCOORD_0"] = Accessor(View(Bytes(p.Uvs), 34962), 5126, p.Uvs.Length, "VEC2"),
            };
            if (p.Colors is { } colors) attributes["COLOR_0"] = Accessor(View(Bytes(colors), 34962), 5126, colors.Length, "VEC4");
            if (p.Paint is { } paint) attributes["_PAINT"] = Accessor(View(paint, 34962), 5121, paint.Length / 4, "VEC4", normalized: true);
            if (p.Uvs2 is { } uvs2 && p.Blend is { } blend)
            {
                attributes["TEXCOORD_1"] = Accessor(View(Bytes(uvs2), 34962), 5126, uvs2.Length, "VEC2");
                attributes["_BLEND"] = Accessor(View(Bytes(blend), 34962), 5126, blend.Length, "SCALAR");
            }
            if (p.Joints is { } joints && p.Weights is { } weights)
            {
                attributes["JOINTS_0"] = Accessor(View(Bytes(joints), 34962), 5123, joints.Length / 4, "VEC4");
                attributes["WEIGHTS_0"] = Accessor(View(Bytes(weights), 34962), 5126, weights.Length / 4, "VEC4");
            }
            prims.Add(new JsonObject
            {
                ["attributes"] = attributes,
                ["indices"] = Accessor(View(Bytes(p.Indices), 34963), 5125, p.Indices.Length, "SCALAR"),
                ["material"] = p.Material,
            });
        }
        meshes.Add(new JsonObject { ["name"] = name, ["primitives"] = prims });
        return meshes.Count - 1;
    }

    public void Node(string name, int mesh, Matrix4x4 m, int? skin = null)
    {
        var node = new JsonObject { ["name"] = name, ["mesh"] = mesh };
        if (skin is { } s) node["skin"] = s;
        else node["matrix"] = Matrix(m);
        nodes.Add(node);
    }

    // A mesh that rides on another node, such as a weapon in a hand.
    public void Child(int parent, string name, int mesh, Matrix4x4 m)
    {
        Node(name, mesh, m);
        var node = nodes[parent]!.AsObject();
        if (node["children"] is not JsonArray kids) node["children"] = kids = new JsonArray();
        kids.Add(nodes.Count - 1);
        childNodes.Add(nodes.Count - 1);
    }

    private static JsonArray Matrix(Matrix4x4 m) =>
        new(m.M11, m.M12, m.M13, m.M14, m.M21, m.M22, m.M23, m.M24, m.M31, m.M32, m.M33, m.M34, m.M41, m.M42, m.M43, m.M44);

    // The skeleton as a node hierarchy in its reference pose, plus a skin binding to it.
    public (int Skin, int[] Joints) Skeleton(Skeleton s)
    {
        var first = nodes.Count;
        for (var i = 0; i < s.Names.Length; i++)
        {
            var t = s.Translations[i]; var r = s.Rotations[i]; var sc = s.Scales[i];
            nodes.Add(new JsonObject
            {
                ["name"] = s.Names[i],
                ["translation"] = new JsonArray(t.X, t.Y, t.Z),
                ["rotation"] = new JsonArray(r.X, r.Y, r.Z, r.W),
                ["scale"] = new JsonArray(sc.X, sc.Y, sc.Z),
            });
        }
        for (var i = 0; i < s.Names.Length; i++)
        {
            if (s.Parents[i] < 0) continue;
            var parent = nodes[first + s.Parents[i]]!.AsObject();
            if (parent["children"] is not JsonArray kids) parent["children"] = kids = new JsonArray();
            kids.Add(first + i);
            childNodes.Add(first + i);
        }
        var world = s.WorldMatrices();
        var inverse = new float[world.Length * 16];
        for (var i = 0; i < world.Length; i++)
        {
            Matrix4x4.Invert(world[i], out var inv);
            var m = inv;
            float[] f = [m.M11, m.M12, m.M13, m.M14, m.M21, m.M22, m.M23, m.M24, m.M31, m.M32, m.M33, m.M34, m.M41, m.M42, m.M43, m.M44];
            f.CopyTo(inverse, i * 16);
        }
        var joints = Enumerable.Range(first, s.Names.Length).ToArray();
        skins.Add(new JsonObject
        {
            ["joints"] = new JsonArray(joints.Select(j => (JsonNode)j).ToArray()),
            ["inverseBindMatrices"] = Accessor(View(Bytes(inverse)), 5126, world.Length, "MAT4"),
            ["skeleton"] = first + Array.FindIndex(s.Parents, p => p < 0),
        });
        return (skins.Count - 1, joints);
    }

    // Another name for an animation already here, sharing its data.
    public void SameAnimation(string name, string other)
    {
        if (animations.FirstOrDefault(a => (string?)a!["name"] == name)?.DeepClone() is not JsonObject copy) return;
        copy["name"] = other;
        animations.Add(copy);
    }

    // Channels that never leave the reference pose are dropped; one that holds still keeps two keys.
    public void Animation(SampledAnimation a, int[] joints, Skeleton s)
    {
        var times = Enumerable.Range(0, a.Frames).Select(f => f * a.FrameDuration).ToArray();
        var input = Accessor(View(Bytes(times)), 5126, times.Length, "SCALAR", new JsonArray(times[0]), new JsonArray(times[^1]));
        var samplers = new JsonArray(); var channels = new JsonArray();
        int? ends = null;
        void Channel(int node, string path, float[] values, string type)
        {
            var size = values.Length / a.Frames;
            var still = a.Frames > 2;
            for (var i = size; still && i < values.Length; i++) still = MathF.Abs(values[i] - values[i % size]) < 1e-5f;
            if (still) ends ??= Accessor(View(Bytes(new[] { times[0], times[^1] })), 5126, 2, "SCALAR", new JsonArray(times[0]), new JsonArray(times[^1]));
            if (still) values = [.. values[..size], .. values[..size]];
            samplers.Add(new JsonObject { ["input"] = still ? ends!.Value : input, ["output"] = Accessor(View(Bytes(values)), 5126, still ? 2 : a.Frames, type), ["interpolation"] = "LINEAR" });
            channels.Add(new JsonObject { ["sampler"] = samplers.Count - 1, ["target"] = new JsonObject { ["node"] = node, ["path"] = path } });
        }
        foreach (var (bone, (t, r, sc)) in a.Tracks)
        {
            if (t.Any(v => Vector3.DistanceSquared(v, s.Translations[bone]) > 1e-8f))
                Channel(joints[bone], "translation", t.SelectMany(v => new[] { v.X, v.Y, v.Z }).ToArray(), "VEC3");
            if (r.Any(q => MathF.Abs(Quaternion.Dot(q, s.Rotations[bone])) < 0.99999f))
            {
                // Keep successive keys in the same hemisphere so interpolation takes the short way.
                var fixedR = (Quaternion[])r.Clone();
                for (var i = 1; i < fixedR.Length; i++) if (Quaternion.Dot(fixedR[i], fixedR[i - 1]) < 0) fixedR[i] = Quaternion.Negate(fixedR[i]);
                Channel(joints[bone], "rotation", fixedR.SelectMany(q => new[] { q.X, q.Y, q.Z, q.W }).ToArray(), "VEC4");
            }
            if (sc.Any(v => Vector3.DistanceSquared(v, s.Scales[bone]) > 1e-8f))
                Channel(joints[bone], "scale", sc.SelectMany(v => new[] { v.X, v.Y, v.Z }).ToArray(), "VEC3");
        }
        if (channels.Count > 0) animations.Add(new JsonObject { ["name"] = a.Name, ["samplers"] = samplers, ["channels"] = channels });
    }

    // Writes the file and returns its size.
    public long Save(string path)
    {
        var root = new JsonObject
        {
            ["asset"] = new JsonObject { ["version"] = "2.0", ["generator"] = "FluffySimWeb extractor" },
            ["scene"] = 0,
            ["scenes"] = new JsonArray(new JsonObject { ["nodes"] = new JsonArray(Enumerable.Range(0, nodes.Count).Where(i => !childNodes.Contains(i)).Select(i => (JsonNode)i).ToArray()) }),
            ["nodes"] = nodes, ["meshes"] = meshes, ["materials"] = materials, ["accessors"] = accessors,
            ["bufferViews"] = bufferViews, ["buffers"] = new JsonArray(new JsonObject { ["byteLength"] = binLength }),
        };
        if (skins.Count > 0) root["skins"] = skins;
        if (animations.Count > 0) root["animations"] = animations;
        if (textures.Count > 0) { root["textures"] = textures; root["images"] = images; root["samplers"] = new JsonArray(new JsonObject { ["wrapS"] = 10497, ["wrapT"] = 10497 }); foreach (var t in textures) t!["sampler"] = 0; }
        var json = Encoding.UTF8.GetBytes(root.ToJsonString());
        var jsonPad = (4 - json.Length % 4) % 4;
        Pad();
        using var o = File.Create(path);
        using var w = new BinaryWriter(o);
        w.Write(0x46546C67u); w.Write(2u); w.Write((uint)(12 + 8 + json.Length + jsonPad + 8 + binLength));
        w.Write((uint)(json.Length + jsonPad)); w.Write(0x4E4F534Au); w.Write(json); for (var i = 0; i < jsonPad; i++) w.Write((byte)' ');
        w.Write((uint)binLength); w.Write(0x004E4942u); foreach (var piece in bin) w.Write(piece);
        return o.Position;
    }

    private static byte[] Bytes<T>(T[] data) where T : unmanaged => System.Runtime.InteropServices.MemoryMarshal.AsBytes(data.AsSpan()).ToArray();
}
