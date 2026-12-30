using System.Numerics;
using System.Text;

// LOD 0 of a model as plain arrays, decoded from the vertex declarations.
sealed class MdlReader
{
    public sealed class MeshData
    {
        public Vector3[] Positions = [];
        public Vector3[] Normals = [];
        public Vector2[] Uvs = [];
        public Vector2[]? Uvs2;
        public Vector4[]? Colors;
        // Skeleton-wide bone indices (already mapped through the mesh's bone table) and weights.
        public ushort[][]? Joints;
        public float[][]? Weights;
        public uint[] Indices = [];
        public List<(int Start, int Count, string[] Attributes)> Parts = [];
        public string Material = "";
    }

    public List<MeshData> Meshes { get; } = [];
    public string[] BoneNames { get; }

    // Some background parts list no regular LOD 0 meshes; the game still draws their meshes that
    // aren't water or shadow ones.
    private static IEnumerable<int> MeshIndices(Mdl mdl)
    {
        var lod = mdl.Lods[0];
        if (lod.MeshCount > 0) return Enumerable.Range(lod.MeshIndex, lod.MeshCount);
        var special = new HashSet<int>();
        for (var k = 0; k < 6; k += 2)
            for (var i = 0; i < lod.Extra[k + 1]; i++) special.Add(lod.Extra[k] + i);
        return Enumerable.Range(0, mdl.Meshes.Length).Where(i => !special.Contains(i));
    }

    public MdlReader(Mdl mdl)
    {
        BoneNames = mdl.Bones;
        var materials = mdl.Materials;
        var lod = mdl.Lods[0];
        var data = mdl.Data;
        foreach (var m in MeshIndices(mdl))
        {
            var mesh = mdl.Meshes[m];
            var decl = mdl.Declarations[m];
            var count = mesh.VertexCount;
            var md = new MeshData
            {
                Positions = new Vector3[count], Normals = new Vector3[count], Uvs = new Vector2[count],
                Material = mesh.MaterialIndex < materials.Length ? materials[mesh.MaterialIndex] : "",
            };
            var boneTable = mesh.BoneTableIndex < mdl.BoneTables.Length ? mdl.BoneTables[mesh.BoneTableIndex] : null;
            for (var i = 0; i < count; i++) md.Normals[i] = Vector3.UnitY;
            foreach (var e in decl)
            {
                var stride = mesh.VertexBufferStride[e.Stream];
                var baseOffset = (int)(lod.VertexDataOffset + mesh.VertexBufferOffset[e.Stream] + e.Offset);
                for (var i = 0; i < count; i++)
                {
                    var at = baseOffset + i * stride;
                    switch (e.Usage)
                    {
                        case 0: var p = Read(data, at, e.Type); md.Positions[i] = new(p.X, p.Y, p.Z); break;
                        case 3:
                            var n = Read(data, at, e.Type);
                            var nv = e.Type == 8 ? new Vector3(n.X * 2 - 1, n.Y * 2 - 1, n.Z * 2 - 1) : new Vector3(n.X, n.Y, n.Z);
                            md.Normals[i] = nv.LengthSquared() > 1e-8f ? Vector3.Normalize(nv) : Vector3.UnitY;
                            break;
                        case 4 when e.UsageIndex == 0: var uv = Read(data, at, e.Type); md.Uvs[i] = new(uv.X, uv.Y);
                            if (e.Type is 3 or 14) (md.Uvs2 ??= new Vector2[count])[i] = new(uv.Z, uv.W);
                            break;
                        case 7 when e.UsageIndex == 0: (md.Colors ??= new Vector4[count])[i] = Read(data, at, e.Type); break;
                        case 2:
                            md.Joints ??= new ushort[count][];
                            var idx = ReadIndices(data, at, e.Type);
                            if (boneTable is not null) idx = idx.Select(b => b < boneTable.Length ? boneTable[b] : (ushort)0).ToArray();
                            md.Joints[i] = md.Joints[i] is { } prior ? prior.Concat(idx).ToArray() : idx;
                            break;
                        case 1:
                            md.Weights ??= new float[count][];
                            // Eight-influence vertices store weights and indices as eight bytes each.
                            float[] ws = e.Type == 17
                                ? Enumerable.Range(0, 8).Select(k => data[at + k] / 255f).ToArray()
                                : Read(data, at, e.Type) is var w ? [w.X, w.Y, w.Z, w.W] : [];
                            md.Weights[i] = md.Weights[i] is { } priorW ? priorW.Concat(ws).ToArray() : ws;
                            break;
                    }
                }
            }
            var indexBase = (int)(lod.IndexDataOffset + mesh.StartIndex * 2);
            md.Indices = new uint[mesh.IndexCount];
            for (var i = 0; i < mesh.IndexCount; i++) md.Indices[i] = BitConverter.ToUInt16(data, indexBase + i * 2);
            foreach (var s in mdl.Submeshes.Skip(mesh.SubmeshIndex).Take(mesh.SubmeshCount)) md.Parts.Add(((int)(s.StartIndex - mesh.StartIndex), (int)s.IndexCount, s.Attributes));
            Meshes.Add(md);
        }
    }

    private static Vector4 Read(byte[] d, int at, byte type) => type switch
    {
        0 => new(F(d, at), 0, 0, 1),
        1 => new(F(d, at), F(d, at + 4), 0, 1),
        2 => new(F(d, at), F(d, at + 4), F(d, at + 8), 1),
        3 => new(F(d, at), F(d, at + 4), F(d, at + 8), F(d, at + 12)),
        5 => new(d[at], d[at + 1], d[at + 2], d[at + 3]),
        8 => new(d[at] / 255f, d[at + 1] / 255f, d[at + 2] / 255f, d[at + 3] / 255f),
        6 => new(S(d, at), S(d, at + 2), 0, 1),
        7 => new(S(d, at), S(d, at + 2), S(d, at + 4), S(d, at + 6)),
        9 => new(S(d, at) / 32767f, S(d, at + 2) / 32767f, 0, 1),
        10 => new(S(d, at) / 32767f, S(d, at + 2) / 32767f, S(d, at + 4) / 32767f, S(d, at + 6) / 32767f),
        13 => new(H(d, at), H(d, at + 2), 0, 1),
        14 => new(H(d, at), H(d, at + 2), H(d, at + 4), H(d, at + 6)),
        16 => new(U(d, at) / 65535f, U(d, at + 2) / 65535f, 0, 1),
        17 => new(U(d, at) / 65535f, U(d, at + 2) / 65535f, U(d, at + 4) / 65535f, U(d, at + 6) / 65535f),
        _ => throw new NotSupportedException($"vertex type {type}"),
    };

    private static ushort[] ReadIndices(byte[] d, int at, byte type) => type switch
    {
        5 or 8 => [d[at], d[at + 1], d[at + 2], d[at + 3]],
        16 => [U(d, at), U(d, at + 2)],
        17 => [d[at], d[at + 1], d[at + 2], d[at + 3], d[at + 4], d[at + 5], d[at + 6], d[at + 7]],
        _ => throw new NotSupportedException($"blend index type {type}"),
    };

    private static float F(byte[] d, int at) => BitConverter.ToSingle(d, at);
    private static float H(byte[] d, int at) => (float)BitConverter.ToHalf(d, at);
    private static short S(byte[] d, int at) => BitConverter.ToInt16(d, at);
    private static ushort U(byte[] d, int at) => BitConverter.ToUInt16(d, at);

    private static string ReadString(byte[] strings, int offset)
    {
        var end = Array.IndexOf(strings, (byte)0, offset);
        return Encoding.UTF8.GetString(strings, offset, (end < 0 ? strings.Length : end) - offset);
    }
}
