using System.Text;

// The model file's structure up to the bone tables, which is all the exporter reads. Versions 5
// (fixed 64-entry bone tables) and 6 (packed bone tables) are handled.
sealed class Mdl
{
    public readonly record struct Element(byte Stream, byte Offset, byte Type, byte Usage, byte UsageIndex);
    public readonly record struct Lod(ushort MeshIndex, ushort MeshCount, uint VertexDataOffset, uint IndexDataOffset, ushort[] Extra);
    public readonly record struct Mesh(ushort VertexCount, uint IndexCount, ushort MaterialIndex, ushort BoneTableIndex, uint StartIndex, uint[] VertexBufferOffset, byte[] VertexBufferStride, ushort SubmeshIndex, ushort SubmeshCount);
    // A run of a mesh's indices, and what must be switched on for it to show.
    public sealed record Submesh(uint StartIndex, uint IndexCount, string[] Attributes);

    public uint Version;
    public byte[] Data = [];
    public Element[][] Declarations = [];
    public Lod[] Lods = [];
    public Mesh[] Meshes = [];
    public string[] Materials = [];
    public Submesh[] Submeshes = [];
    public string[] Bones = [];
    public ushort[][] BoneTables = [];

    public static Mdl Parse(byte[] data)
    {
        var m = new Mdl { Data = data };
        using var r = new BinaryReader(new MemoryStream(data));
        m.Version = r.ReadUInt32();
        r.ReadUInt32(); r.ReadUInt32();
        var declCount = r.ReadUInt16();
        r.ReadUInt16();
        r.BaseStream.Position = 0x44;
        m.Declarations = new Element[declCount][];
        for (var d = 0; d < declCount; d++)
        {
            var list = new List<Element>();
            for (var e = 0; e < 17; e++)
            {
                var el = new Element(r.ReadByte(), r.ReadByte(), r.ReadByte(), r.ReadByte(), r.ReadByte());
                r.ReadBytes(3);
                if (el.Stream != 255) list.Add(el);
                else { r.ReadBytes((16 - e) * 8); break; }
            }
            m.Declarations[d] = list.ToArray();
        }
        r.ReadUInt16(); r.ReadUInt16();
        var stringSize = r.ReadUInt32();
        var strings = r.ReadBytes((int)stringSize);

        r.ReadSingle();
        var meshCount = r.ReadUInt16();
        var attributeCount = r.ReadUInt16();
        var submeshCount = r.ReadUInt16();
        var materialCount = r.ReadUInt16();
        var boneCount = r.ReadUInt16();
        var boneTableCount = r.ReadUInt16();
        r.ReadUInt16(); r.ReadUInt16(); r.ReadUInt16();
        r.ReadByte();
        r.ReadByte();
        var elementIdCount = r.ReadUInt16();
        var terrainShadowMeshCount = r.ReadByte();
        var flags2 = r.ReadByte();
        r.ReadSingle(); r.ReadSingle();
        r.ReadUInt16();
        var terrainShadowSubmeshCount = r.ReadUInt16();
        r.ReadByte(); r.ReadByte(); r.ReadByte(); r.ReadByte();
        var boneTableArrayCountTotal = r.ReadUInt16();
        r.ReadUInt16(); r.ReadUInt16();
        r.ReadBytes(6);

        r.ReadBytes(elementIdCount * 32);
        m.Lods = new Lod[3];
        for (var i = 0; i < 3; i++)
        {
            var meshIndex = r.ReadUInt16();
            var count = r.ReadUInt16();
            r.ReadBytes(8);
            var extra = Enumerable.Range(0, 8).Select(_ => r.ReadUInt16()).ToArray();
            r.ReadBytes(24);
            m.Lods[i] = new Lod(meshIndex, count, r.ReadUInt32(), r.ReadUInt32(), extra);
        }
        if ((flags2 & 0x10) != 0) r.ReadBytes(3 * 40);
        m.Meshes = new Mesh[meshCount];
        for (var i = 0; i < meshCount; i++)
        {
            var vertexCount = r.ReadUInt16(); r.ReadUInt16();
            var indexCount = r.ReadUInt32();
            var material = r.ReadUInt16();
            var submeshIndex = r.ReadUInt16(); var submeshes = r.ReadUInt16();
            var boneTable = r.ReadUInt16();
            var startIndex = r.ReadUInt32();
            uint[] offsets = [r.ReadUInt32(), r.ReadUInt32(), r.ReadUInt32()];
            byte[] strides = [r.ReadByte(), r.ReadByte(), r.ReadByte()];
            r.ReadByte();
            m.Meshes[i] = new Mesh(vertexCount, indexCount, material, boneTable, startIndex, offsets, strides, submeshIndex, submeshes);
        }
        var attributes = Enumerable.Range(0, attributeCount).Select(_ => Str(strings, r.ReadUInt32())).ToArray();
        r.ReadBytes(terrainShadowMeshCount * 20);
        m.Submeshes = new Submesh[submeshCount];
        for (var i = 0; i < submeshCount; i++)
        {
            var (start, count, mask) = (r.ReadUInt32(), r.ReadUInt32(), r.ReadUInt32());
            r.ReadUInt16(); r.ReadUInt16();
            m.Submeshes[i] = new Submesh(start, count, [.. attributes.Where((_, k) => k < 32 && (mask >> k & 1) != 0)]);
        }
        r.ReadBytes(terrainShadowSubmeshCount * 10);
        m.Materials = Enumerable.Range(0, materialCount).Select(_ => Str(strings, r.ReadUInt32())).ToArray();
        m.Bones = Enumerable.Range(0, boneCount).Select(_ => Str(strings, r.ReadUInt32())).ToArray();
        m.BoneTables = new ushort[boneTableCount][];
        if (m.Version <= 0x01000005)
        {
            for (var t = 0; t < boneTableCount; t++)
            {
                var idx = Enumerable.Range(0, 64).Select(_ => r.ReadUInt16()).ToArray();
                var n = r.ReadByte(); r.ReadBytes(3);
                m.BoneTables[t] = idx[..n];
            }
        }
        else
        {
            // Each table's offset counts 4-byte units from its own header entry.
            var start = r.BaseStream.Position;
            var heads = Enumerable.Range(0, boneTableCount).Select(_ => (Offset: r.ReadUInt16(), Count: r.ReadUInt16())).ToArray();
            for (var t = 0; t < boneTableCount; t++)
            {
                r.BaseStream.Position = start + t * 4L + heads[t].Offset * 4L;
                m.BoneTables[t] = Enumerable.Range(0, heads[t].Count).Select(_ => r.ReadUInt16()).ToArray();
            }
        }
        return m;
    }

    private static string Str(byte[] strings, uint offset)
    {
        if (offset >= strings.Length) return "";
        var end = Array.IndexOf(strings, (byte)0, (int)offset);
        return Encoding.UTF8.GetString(strings, (int)offset, (end < 0 ? strings.Length : end) - (int)offset);
    }
}
