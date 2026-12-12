using System.Text;

// Reader for Havok's 2012 binary tagfile (magic CAB00D1E D011FACE), the format of FFXIV's .sklb
// and .pap Havok blocks. The stream is self-describing: class definitions arrive inline before
// the objects that use them. Objects come back as dictionaries of member name → value.
sealed class Tagfile
{
    public sealed class HkClass
    {
        public string Name = "";
        public int Version;
        public HkClass? Parent;
        public List<(string Name, int Type, int Tuple, string? ClassName)> Members = [];

        public IEnumerable<(string Name, int Type, int Tuple, string? ClassName)> AllMembers()
            => (Parent?.AllMembers() ?? []).Concat(Members);
    }

    public sealed class HkObject
    {
        public HkClass Class = null!;
        public Dictionary<string, object?> Fields = new();
        public object? this[string name] => Fields.GetValueOrDefault(name);
        public override string ToString() => $"<{Class.Name}>";
    }

    private const int TypeVoid = 0, TypeByte = 1, TypeInt = 2, TypeReal = 3, TypeVec4 = 4, TypeVec8 = 5, TypeVec12 = 6, TypeVec16 = 7,
        TypeObject = 8, TypeStruct = 9, TypeCString = 10, FlagArray = 0x10, FlagTuple = 0x20;

    private readonly byte[] d;
    private int pos;
    private readonly List<string?> strings = ["", null];
    private readonly List<HkClass?> classes = [null];
    public List<HkObject> Objects { get; } = [];
    public HkObject? Root { get; private set; }

    public Tagfile(byte[] data, int offset)
    {
        d = data;
        pos = offset;
        if (BitConverter.ToUInt32(d, pos) != 0xCAB00D1E || BitConverter.ToUInt32(d, pos + 4) != 0xD011FACE)
            throw new InvalidDataException("not a Havok binary tagfile");
        pos += 8;
        while (pos < d.Length)
        {
            var tag = ReadInt();
            switch (tag)
            {
                case 1: ReadInt(); break;
                case 2: ReadClass(); break;
                case 3 or 4:
                    var obj = ReadObjectBody(tag == 4);
                    Root ??= obj;
                    break;
                case 7: Resolve(); return;
                default: throw new InvalidDataException($"tag {tag} at 0x{pos:X}");
            }
        }
        Resolve();
    }

    public IEnumerable<HkObject> OfClass(string name) => Objects.Where(o => IsA(o.Class, name));

    private static bool IsA(HkClass? c, string name) => c is not null && (c.Name == name || IsA(c.Parent, name));

    private void ReadClass()
    {
        var c = new HkClass { Name = ReadString() ?? "", Version = ReadInt() };
        c.Parent = classes[ReadInt()];
        var count = ReadInt();
        for (var i = 0; i < count; i++)
        {
            var name = ReadString() ?? "";
            var type = ReadInt();
            var tuple = (type & FlagTuple) != 0 ? ReadInt() : 0;
            var basic = type & 0xF;
            var cls = basic is TypeObject or TypeStruct ? ReadString() : null;
            c.Members.Add((name, type, tuple, cls));
        }
        classes.Add(c);
    }

    private HkClass ClassNamed(string? name) => classes.First(c => c?.Name == name)!;

    private HkObject ReadObjectBody(bool remember)
    {
        var cls = classes[ReadInt()]!;
        var obj = new HkObject { Class = cls };
        Objects.Add(obj);
        _ = remember;
        ReadFields(obj, cls);
        return obj;
    }

    private void ReadFields(HkObject obj, HkClass cls)
    {
        var members = cls.AllMembers().ToList();
        var present = ReadBitfield(members.Count);
        for (var i = 0; i < members.Count; i++)
        {
            if (!present[i]) continue;
            var m = members[i];
            obj.Fields[m.Name] = ReadValue(m.Type, m.Tuple, m.ClassName);
        }
    }

    private bool[] ReadBitfield(int count)
    {
        var bits = new bool[count];
        var bytes = (count + 7) / 8;
        for (var i = 0; i < count; i++) bits[i] = (d[pos + i / 8] & (1 << (i % 8))) != 0;
        pos += bytes;
        return bits;
    }

    private object? ReadValue(int type, int tuple, string? className)
    {
        if ((type & FlagArray) != 0) return ReadArray(type & 0xF, ReadInt(), className);
        if ((type & FlagTuple) != 0) return ReadArray(type & 0xF, tuple, className);
        return ReadSingle(type & 0xF, className);
    }

    private object? ReadSingle(int basic, string? className) => basic switch
    {
        TypeVoid => null,
        TypeByte => d[pos++],
        TypeInt => (long)ReadInt(),
        TypeReal => ReadFloat(),
        TypeVec4 => ReadFloats(4),
        TypeVec8 => ReadFloats(8),
        TypeVec12 => ReadFloats(12),
        TypeVec16 => ReadFloats(16),
        TypeObject => ReadObjectRef(),
        TypeStruct => ReadStruct(className),
        TypeCString => ReadString(),
        _ => throw new InvalidDataException($"type {basic}"),
    };

    private HkObject ReadStruct(string? className)
    {
        var cls = ClassNamed(className);
        var obj = new HkObject { Class = cls };
        ReadFields(obj, cls);
        return obj;
    }

    // References are indices into the top-level object stream (1-based, 0 = null), which may
    // point forward; Resolve swaps them for the objects once everything is read.
    private readonly record struct ObjRef(int Index);

    private object? ReadObjectRef()
    {
        var index = ReadInt();
        return index == 0 ? null : new ObjRef(index);
    }

    private void Resolve()
    {
        object? Fix(object? v) => v switch
        {
            ObjRef r => r.Index - 1 < Objects.Count ? Objects[r.Index - 1] : null,
            object?[] a => a.Select(Fix).ToArray(),
            HkObject o => FixObject(o),
            _ => v,
        };
        HkObject FixObject(HkObject o)
        {
            foreach (var k in o.Fields.Keys.ToList()) o.Fields[k] = Fix(o.Fields[k]);
            return o;
        }
        foreach (var o in Objects.ToList()) FixObject(o);
    }

    private object ReadArray(int basic, int count, string? className)
    {
        switch (basic)
        {
            case TypeByte: { var a = d.AsSpan(pos, count).ToArray(); pos += count; return a; }
            case TypeInt:
            {
                // Int arrays carry their element width first; 0 means plain varints follow.
                var a = new long[count];
                var width = count > 0 ? ReadInt() : 0;
                for (var i = 0; i < count; i++) a[i] = ReadInt();
                _ = width;
                return a;
            }
            case TypeReal: return ReadFloats(count);
            case TypeVec4 or TypeVec8 or TypeVec12 or TypeVec16:
            {
                var n = basic switch { TypeVec4 => 4, TypeVec8 => 8, TypeVec12 => 12, _ => 16 };
                return Enumerable.Range(0, count).Select(_ => ReadFloats(n)).ToArray();
            }
            case TypeCString: return Enumerable.Range(0, count).Select(_ => ReadString()).ToArray();
            case TypeObject: return Enumerable.Range(0, count).Select(_ => ReadObjectRef()).ToArray();
            case TypeStruct:
            {
                var cls = ClassNamed(className);
                var items = Enumerable.Range(0, count).Select(_ => new HkObject { Class = cls }).ToArray();
                if (count == 0) return items;
                var members = cls.AllMembers().ToList();
                var present = ReadBitfield(members.Count);
                for (var m = 0; m < members.Count; m++)
                {
                    if (!present[m]) continue;
                    var member = members[m];
                    var values = (member.Type & FlagArray) != 0
                        ? Enumerable.Range(0, count).Select(_ => ReadValue(member.Type, member.Tuple, member.ClassName)).ToArray()
                        : (member.Type & FlagTuple) != 0
                            ? Enumerable.Range(0, count).Select(_ => (object?)ReadArray(member.Type & 0xF, member.Tuple, member.ClassName)).ToArray()
                            : ToObjects(ReadArray(member.Type & 0xF, count, member.ClassName), count);
                    for (var i = 0; i < count; i++) items[i].Fields[member.Name] = values[i];
                }
                return items;
            }
            default: throw new InvalidDataException($"array of type {basic}");
        }
    }

    private static object?[] ToObjects(object array, int count) => array switch
    {
        byte[] b => b.Select(x => (object?)x).ToArray(),
        long[] l => l.Select(x => (object?)x).ToArray(),
        float[] f => f.Select(x => (object?)x).ToArray(),
        object?[] o => o,
        _ => new object?[count],
    };

    private int ReadInt()
    {
        ulong v = 0;
        var shift = 0;
        byte b;
        do { b = d[pos++]; v |= (ulong)(b & 0x7F) << shift; shift += 7; } while ((b & 0x80) != 0);
        return (int)((long)(v >> 1) ^ -(long)(v & 1));
    }

    private float ReadFloat() { var f = BitConverter.ToSingle(d, pos); pos += 4; return f; }

    private float[] ReadFloats(int n) { var a = new float[n]; for (var i = 0; i < n; i++) a[i] = ReadFloat(); return a; }

    private string? ReadString()
    {
        var len = ReadInt();
        if (len > 0)
        {
            var s = Encoding.UTF8.GetString(d, pos, len);
            pos += len;
            strings.Add(s);
            return s;
        }
        return strings[-len - 1];
    }
}
