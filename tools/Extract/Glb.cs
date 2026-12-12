using System.Numerics;
using System.Text;
using System.Text.Json.Nodes;

// A small glTF 2.0 binary writer: meshes of indexed triangles with position, normal, uv and
// vertex colour, PNG base-colour textures, and a flat list of instanced nodes.
sealed class Glb
{
    private readonly MemoryStream bin = new();
    private readonly JsonArray bufferViews = [], accessors = [], meshes = [], nodes = [], materials = [], textures = [], images = [];
    private readonly Dictionary<string, int> materialIndex = new();

    private int View(ReadOnlySpan<byte> data, int? target = null)
    {
        while (bin.Length % 4 != 0) bin.WriteByte(0);
        var offset = (int)bin.Length;
        bin.Write(data);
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

    public int Material(string key, byte[]? png, bool alphaMask, Vector4? factor = null)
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
        var m = new JsonObject { ["name"] = key, ["pbrMetallicRoughness"] = pbr, ["doubleSided"] = true };
        if (alphaMask) { m["alphaMode"] = "MASK"; m["alphaCutoff"] = 0.5; }
        materials.Add(m);
        return materialIndex[key] = materials.Count - 1;
    }

    public sealed record Primitive(Vector3[] Positions, Vector3[] Normals, Vector2[] Uvs, Vector4[]? Colors, uint[] Indices, int Material);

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

    public void Node(string name, int mesh, Matrix4x4 m)
    {
        nodes.Add(new JsonObject
        {
            ["name"] = name, ["mesh"] = mesh,
            ["matrix"] = new JsonArray(m.M11, m.M12, m.M13, m.M14, m.M21, m.M22, m.M23, m.M24, m.M31, m.M32, m.M33, m.M34, m.M41, m.M42, m.M43, m.M44),
        });
    }

    public byte[] Build()
    {
        var root = new JsonObject
        {
            ["asset"] = new JsonObject { ["version"] = "2.0", ["generator"] = "FluffySimWeb extractor" },
            ["scene"] = 0,
            ["scenes"] = new JsonArray(new JsonObject { ["nodes"] = new JsonArray(Enumerable.Range(0, nodes.Count).Select(i => (JsonNode)i).ToArray()) }),
            ["nodes"] = nodes, ["meshes"] = meshes, ["materials"] = materials, ["accessors"] = accessors,
            ["bufferViews"] = bufferViews, ["buffers"] = new JsonArray(new JsonObject { ["byteLength"] = bin.Length }),
        };
        if (textures.Count > 0) { root["textures"] = textures; root["images"] = images; root["samplers"] = new JsonArray(new JsonObject { ["wrapS"] = 10497, ["wrapT"] = 10497 }); foreach (var t in textures) t!["sampler"] = 0; }
        var json = Encoding.UTF8.GetBytes(root.ToJsonString());
        var jsonPad = (4 - json.Length % 4) % 4;
        while (bin.Length % 4 != 0) bin.WriteByte(0);
        using var o = new MemoryStream();
        using var w = new BinaryWriter(o);
        w.Write(0x46546C67u); w.Write(2u); w.Write((uint)(12 + 8 + json.Length + jsonPad + 8 + bin.Length));
        w.Write((uint)(json.Length + jsonPad)); w.Write(0x4E4F534Au); w.Write(json); for (var i = 0; i < jsonPad; i++) w.Write((byte)' ');
        w.Write((uint)bin.Length); w.Write(0x004E4942u); w.Write(bin.ToArray());
        return o.ToArray();
    }

    private static byte[] Bytes<T>(T[] data) where T : unmanaged => System.Runtime.InteropServices.MemoryMarshal.AsBytes(data.AsSpan()).ToArray();
}
