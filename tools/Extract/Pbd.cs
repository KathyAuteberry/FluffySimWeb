using System.Numerics;
using System.Text;

// chara/xls/boneDeformer/human.pbd: per race, a matrix per bone that moves a vertex skinned to
// that bone from the parent race's body to this race's. Races form a tree rooted at c0101.
sealed class Pbd
{
    private sealed record Deformer(int Parent, Dictionary<string, Matrix4x4> Bones);
    private readonly Dictionary<int, Deformer> races = new();

    public Pbd(byte[] d)
    {
        var count = BitConverter.ToInt32(d, 0);
        var linkBase = 4 + count * 12;
        var raceByDeformerId = new Dictionary<int, int>();
        for (var i = 0; i < count; i++) raceByDeformerId[BitConverter.ToUInt16(d, 4 + i * 12 + 2)] = BitConverter.ToUInt16(d, 4 + i * 12);
        for (var i = 0; i < count; i++)
        {
            var race = BitConverter.ToUInt16(d, 4 + i * 12);
            var id = BitConverter.ToUInt16(d, 4 + i * 12 + 2);
            var offset = BitConverter.ToInt32(d, 4 + i * 12 + 4);
            // Links are indexed by deformer id.
            var parentId = BitConverter.ToInt16(d, linkBase + id * 8);
            var parent = parentId >= 0 ? raceByDeformerId[parentId] : 0;
            var bones = new Dictionary<string, Matrix4x4>();
            if (offset != 0)
            {
                var n = BitConverter.ToInt32(d, offset);
                var m = (offset + 4 + n * 2 + 3) & ~3;
                for (var b = 0; b < n; b++)
                {
                    var nameAt = offset + BitConverter.ToUInt16(d, offset + 4 + b * 2);
                    var name = Encoding.ASCII.GetString(d, nameAt, Array.IndexOf(d, (byte)0, nameAt) - nameAt);
                    var f = Enumerable.Range(0, 12).Select(k => BitConverter.ToSingle(d, m + b * 48 + k * 4)).ToArray();
                    // Rows hold x, y, z with the translation last; System.Numerics multiplies row vectors.
                    bones[name] = new Matrix4x4(f[0], f[4], f[8], 0, f[1], f[5], f[9], 0, f[2], f[6], f[10], 0, f[3], f[7], f[11], 1);
                }
            }
            races[race] = new Deformer(parent, bones);
        }
    }

    public int Parent(int race) => races.TryGetValue(race, out var r) ? r.Parent : 0;

    // The deforms that take a model made for `from` onto `to`, outermost last, or null when `from`
    // isn't one of `to`'s ancestors.
    public List<Dictionary<string, Matrix4x4>>? Path(int from, int to)
    {
        var chain = new List<Dictionary<string, Matrix4x4>>();
        for (var r = to; r != from; r = races[r].Parent)
        {
            if (r == 0 || !races.ContainsKey(r)) return null;
            chain.Add(races[r].Bones);
        }
        chain.Reverse();
        return chain;
    }

    // A bone the deformer doesn't list moves with its nearest listed ancestor.
    public static Matrix4x4 For(Dictionary<string, Matrix4x4> bones, string bone, Skeleton skeleton, IReadOnlyDictionary<string, int> index)
    {
        for (var i = index.GetValueOrDefault(bone, -1); i >= 0; i = skeleton.Parents[i])
            if (bones.TryGetValue(skeleton.Names[i], out var m)) return m;
        return Matrix4x4.Identity;
    }
}
