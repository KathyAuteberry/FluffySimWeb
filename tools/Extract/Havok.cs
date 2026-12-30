using System.Numerics;

// Skeletons and animations out of parsed Havok tagfiles.
sealed class Skeleton
{
    public string[] Names = [];
    public int[] Parents = [];
    public Vector3[] Translations = [];
    public Quaternion[] Rotations = [];
    public Vector3[] Scales = [];

    public static Skeleton FromSklb(byte[] sklb)
    {
        // Older skeleton headers (version 0021) use 16-bit offsets.
        var offset = System.Text.Encoding.ASCII.GetString(sklb, 4, 4) == "0021" ? BitConverter.ToUInt16(sklb, 0x0A) : BitConverter.ToInt32(sklb, 0x0C);
        var tf = new Tagfile(sklb, offset);
        var s = tf.OfClass("hkaSkeleton").First();
        var bones = (object?[])s["bones"]!;
        var pose = Floats(s["referencePose"]);
        var parents = (long[])s["parentIndices"]!;
        return new Skeleton
        {
            Names = bones.Select(b => (string?)((Tagfile.HkObject)b!)["name"] ?? "").ToArray(),
            Parents = parents.Select(p => p < 0 ? -1 : (int)p).ToArray(),
            Translations = pose.Select(p => new Vector3(p[0], p[1], p[2])).ToArray(),
            Rotations = pose.Select(p => Quaternion.Normalize(new Quaternion(p[4], p[5], p[6], p[7]))).ToArray(),
            Scales = pose.Select(p => new Vector3(p[8], p[9], p[10])).ToArray(),
        };
    }

    private static float[][] Floats(object? v) => v switch
    {
        float[][] f => f,
        object?[] o => o.Select(x => x switch
        {
            float[] f => f,
            object?[] inner => inner.Select(Convert.ToSingle).ToArray(),
            _ => throw new InvalidDataException($"pose entry {x?.GetType().Name}"),
        }).ToArray(),
        float[] flat => Enumerable.Range(0, flat.Length / 12).Select(i => flat[(i * 12)..(i * 12 + 12)]).ToArray(),
        _ => throw new InvalidDataException($"referencePose {v?.GetType().Name}"),
    };

    // Adds a partial skeleton (face, hair, gear extras). Its chain down from the root repeats
    // bones already here; only the new bones are appended, parented by name.
    public void Merge(Skeleton extra)
    {
        var index = Names.Select((n, i) => (n, i)).GroupBy(x => x.n).ToDictionary(g => g.Key, g => g.First().i);
        var names = Names.ToList(); var parents = Parents.ToList();
        var t = Translations.ToList(); var r = Rotations.ToList(); var s = Scales.ToList();
        for (var i = 0; i < extra.Names.Length; i++)
        {
            if (index.ContainsKey(extra.Names[i])) continue;
            var parentName = extra.Parents[i] >= 0 ? extra.Names[extra.Parents[i]] : null;
            index[extra.Names[i]] = names.Count;
            names.Add(extra.Names[i]);
            parents.Add(parentName is not null && index.TryGetValue(parentName, out var p) ? p : -1);
            t.Add(extra.Translations[i]); r.Add(extra.Rotations[i]); s.Add(extra.Scales[i]);
        }
        Names = names.ToArray(); Parents = parents.ToArray();
        Translations = t.ToArray(); Rotations = r.ToArray(); Scales = s.ToArray();
    }

    public Matrix4x4[] WorldMatrices()
    {
        var world = new Matrix4x4[Names.Length];
        for (var i = 0; i < Names.Length; i++)
        {
            var local = Matrix4x4.CreateScale(Scales[i]) * Matrix4x4.CreateFromQuaternion(Rotations[i]) * Matrix4x4.CreateTranslation(Translations[i]);
            world[i] = Parents[i] >= 0 ? local * world[Parents[i]] : local;
        }
        return world;
    }
}

// One animation sampled per frame: per bone, local translation/rotation/scale (null = untouched).
sealed class SampledAnimation
{
    public string Name = "";
    public float FrameDuration;
    public int Frames;
    public Dictionary<int, (Vector3[] T, Quaternion[] R, Vector3[] S)> Tracks = new();
}

static class Pap
{
    public sealed record Info(string Name, int HavokIndex);

    public static List<Info> Animations(byte[] pap)
    {
        var count = BitConverter.ToUInt16(pap, 0x08);
        var infoOffset = BitConverter.ToInt32(pap, 0x0E);
        var list = new List<Info>();
        for (var i = 0; i < count; i++)
        {
            var at = infoOffset + i * 40;
            var end = Array.IndexOf(pap, (byte)0, at, 32);
            var name = System.Text.Encoding.ASCII.GetString(pap, at, (end < 0 ? at + 32 : end) - at);
            list.Add(new(name, BitConverter.ToUInt16(pap, at + 34)));
        }
        return list;
    }

    public static Tagfile Havok(byte[] pap) => new(pap, BitConverter.ToInt32(pap, 0x12));

    // An animation's length in frames of 1/30 s.
    public static int Frames(Tagfile tf, Info info)
    {
        var binding = (Tagfile.HkObject)((object?[])tf.OfClass("hkaAnimationContainer").First()["bindings"]!)[info.HavokIndex]!;
        return (int)MathF.Round((float)((Tagfile.HkObject)binding["animation"]!)["duration"]! * 30);
    }

    public static SampledAnimation Sample(Tagfile tf, Info info, Skeleton skeleton)
    {
        var container = tf.OfClass("hkaAnimationContainer").First();
        var binding = (Tagfile.HkObject)((object?[])container["bindings"]!)[info.HavokIndex]!;
        var anim = (Tagfile.HkObject)binding["animation"]!;
        var trackToBone = (long[])binding["transformTrackToBoneIndices"]!;
        var result = new SampledAnimation
        {
            Name = info.Name,
            Frames = (int)(long)anim["numFrames"]!,
            FrameDuration = (float)anim["frameDuration"]!,
        };
        if (anim.Class.Name != "hkaSplineCompressedAnimation")
            throw new NotSupportedException(anim.Class.Name);
        var spline = new SplineAnimation(anim);
        for (var track = 0; track < spline.Tracks; track++)
        {
            var bone = (int)trackToBone[track];
            if (bone < 0 || bone >= skeleton.Names.Length) continue;
            var t = new Vector3[result.Frames]; var r = new Quaternion[result.Frames]; var s = new Vector3[result.Frames];
            for (var f = 0; f < result.Frames; f++)
            {
                var (pos, rot, scale) = spline.Sample(track, f, skeleton.Translations[bone], skeleton.Rotations[bone], skeleton.Scales[bone]);
                t[f] = pos; r[f] = rot; s[f] = scale;
            }
            result.Tracks[bone] = (t, r, s);
        }
        return result;
    }
}

// hkaSplineCompressedAnimation: per block, a transform mask per track, then each track's
// position, rotation and scale as static values or quantized B-spline control points.
sealed class SplineAnimation
{
    public readonly int Tracks;
    private readonly int numBlocks, maxFramesPerBlock;
    private readonly int[] blockOffsets;
    private readonly byte[] data;
    private readonly Dictionary<int, Block> blocks = new();

    private sealed class Channel
    {
        public int Degree;
        public float[] Knots = [];
        public Vector4[] Points = [];   // spline control points (xyz or quaternion xyzw)
        public Vector4 Static;
        public bool IsSpline, IsStatic;
        public bool[] Axes = new bool[3];       // splined axes
        public bool[] StaticAxes = new bool[3]; // static axes
    }

    private sealed class Block { public (Channel T, Channel R, Channel S)[] Tracks = []; }

    public SplineAnimation(Tagfile.HkObject anim)
    {
        Tracks = (int)(long)anim["numberOfTransformTracks"]!;
        numBlocks = (int)(long)anim["numBlocks"]!;
        maxFramesPerBlock = (int)(long)anim["maxFramesPerBlock"]!;
        blockOffsets = ((long[])anim["blockOffsets"]!).Select(x => (int)x).ToArray();
        data = (byte[])anim["data"]!;
    }

    public (Vector3, Quaternion, Vector3) Sample(int track, int frame, Vector3 refT, Quaternion refR, Vector3 refS)
    {
        var blockIndex = Math.Min(frame / Math.Max(1, maxFramesPerBlock - 1), numBlocks - 1);
        var localFrame = frame - blockIndex * (maxFramesPerBlock - 1);
        if (!blocks.TryGetValue(blockIndex, out var block)) blocks[blockIndex] = block = ReadBlock(blockOffsets[blockIndex]);
        var (tc, rc, sc) = block.Tracks[track];
        var t = Vector(tc, localFrame, Vector3.Zero);
        var s = Vector(sc, localFrame, Vector3.One);
        Quaternion r;
        if (rc.IsSpline) { var q = Evaluate(rc, localFrame); r = Quaternion.Normalize(new Quaternion(q.X, q.Y, q.Z, q.W)); }
        else if (rc.IsStatic) r = new Quaternion(rc.Static.X, rc.Static.Y, rc.Static.Z, rc.Static.W);
        else r = Quaternion.Identity;
        _ = refT; _ = refR; _ = refS;
        return (t, r, s);
    }

    private static Vector3 Vector(Channel c, float frame, Vector3 fallback)
    {
        var v = fallback;
        if (c.IsSpline)
        {
            var p = Evaluate(c, frame);
            if (c.Axes[0]) v.X = p.X; if (c.Axes[1]) v.Y = p.Y; if (c.Axes[2]) v.Z = p.Z;
        }
        // Static axes live in Static even when other axes are splined.
        if (c.IsStatic)
        {
            if (!c.Axes[0] || !c.IsSpline) if (c.StaticAxes[0]) v.X = c.Static.X;
            if (!c.Axes[1] || !c.IsSpline) if (c.StaticAxes[1]) v.Y = c.Static.Y;
            if (!c.Axes[2] || !c.IsSpline) if (c.StaticAxes[2]) v.Z = c.Static.Z;
        }
        return v;
    }

    private Block ReadBlock(int offset)
    {
        var p = offset;
        var masks = new (byte Quant, byte Pos, byte Rot, byte Scale)[Tracks];
        for (var i = 0; i < Tracks; i++) { masks[i] = (data[p], data[p + 1], data[p + 2], data[p + 3]); p += 4; }
        var block = new Block { Tracks = new (Channel, Channel, Channel)[Tracks] };
        for (var i = 0; i < Tracks; i++)
        {
            var m = masks[i];
            var t = ReadVector(ref p, m.Pos, m.Quant & 3);
            var r = ReadRotation(ref p, m.Rot, (m.Quant >> 2) & 0xF);
            var s = ReadVector(ref p, m.Scale, (m.Quant >> 6) & 3);
            block.Tracks[i] = (t, r, s);
        }
        return block;
    }

    private Channel ReadVector(ref int p, byte types, int quant)
    {
        var c = new Channel();
        for (var a = 0; a < 3; a++) { c.Axes[a] = (types & (0x10 << a)) != 0; c.StaticAxes[a] = (types & (1 << a)) != 0; }
        c.IsSpline = c.Axes.Any(x => x);
        c.IsStatic = c.StaticAxes.Any(x => x);
        if (c.IsSpline)
        {
            var n = BitConverter.ToUInt16(data, p); p += 2;
            c.Degree = data[p++];
            var kp = p; c.Knots = Enumerable.Range(0, n + c.Degree + 2).Select(k => (float)data[kp + k]).ToArray();
            p += n + c.Degree + 2;
            p = Align(p, 4);
            var min = new float[3]; var max = new float[3]; var stat = new float[3];
            for (var a = 0; a < 3; a++)
            {
                if (c.Axes[a]) { min[a] = F(ref p); max[a] = F(ref p); }
                else if (c.StaticAxes[a]) stat[a] = F(ref p);
            }
            c.Static = new Vector4(stat[0], stat[1], stat[2], 0);
            c.Points = new Vector4[n + 1];
            for (var k = 0; k <= n; k++)
            {
                var v = new float[3];
                for (var a = 0; a < 3; a++)
                {
                    if (!c.Axes[a]) continue;
                    float q;
                    if (quant == 0) q = data[p++] / 255f;
                    else { q = BitConverter.ToUInt16(data, p) / 65535f; p += 2; }
                    v[a] = min[a] + (max[a] - min[a]) * q;
                }
                c.Points[k] = new Vector4(v[0], v[1], v[2], 0);
            }
            p = Align(p, 4);
        }
        else if (c.IsStatic)
        {
            var stat = new float[3];
            for (var a = 0; a < 3; a++) if (c.StaticAxes[a]) stat[a] = F(ref p);
            c.Static = new Vector4(stat[0], stat[1], stat[2], 0);
        }
        return c;
    }

    private static readonly int[] RotationSize = [4, 5, 6, 3, 2, 16];
    private static readonly int[] RotationAlign = [4, 1, 2, 1, 2, 4];

    private Channel ReadRotation(ref int p, byte types, int quant)
    {
        var c = new Channel { IsSpline = (types & 0xF0) != 0, IsStatic = (types & 0x0F) != 0 };
        if (c.IsSpline)
        {
            var n = BitConverter.ToUInt16(data, p); p += 2;
            c.Degree = data[p++];
            var kp = p; c.Knots = Enumerable.Range(0, n + c.Degree + 2).Select(k => (float)data[kp + k]).ToArray();
            p += n + c.Degree + 2;
            p = Align(p, RotationAlign[quant]);
            c.Points = new Vector4[n + 1];
            for (var k = 0; k <= n; k++) { c.Points[k] = ReadQuat(p, quant); p += RotationSize[quant]; }
        }
        else if (c.IsStatic)
        {
            p = Align(p, RotationAlign[quant]);
            c.Static = ReadQuat(p, quant);
            p += RotationSize[quant];
        }
        p = Align(p, 4);
        return c;
    }

    private Vector4 ReadQuat(int p, int quant)
    {
        switch (quant)
        {
            case 0: // POLAR32
            {
                var v = BitConverter.ToUInt32(data, p);
                const uint rMask = (1 << 10) - 1;
                var r = ((v >> 18) & rMask) / (float)rMask;
                r = 1f - r * r;
                var phiTheta = (float)(v & 0x3FFFF);
                var phi = MathF.Floor(MathF.Sqrt(phiTheta));
                var theta = 0f;
                if (phi > 0)
                {
                    theta = MathF.PI / 4 * (phiTheta - phi * phi) / phi;
                    phi = MathF.PI / 2 / 511f * phi;
                }
                var magnitude = MathF.Sqrt(MathF.Max(0f, 1f - r * r));
                var q = new Vector4(MathF.Sin(phi) * MathF.Cos(theta) * magnitude, MathF.Sin(phi) * MathF.Sin(theta) * magnitude, MathF.Cos(phi) * magnitude, r);
                if ((v & 0x10000000) != 0) q.X = -q.X;
                if ((v & 0x20000000) != 0) q.Y = -q.Y;
                if ((v & 0x40000000) != 0) q.Z = -q.Z;
                if ((v & 0x80000000) != 0) q.W = -q.W;
                return q;
            }
            case 1: // THREECOMP40
            {
                ulong v = 0;
                for (var i = 0; i < 5; i++) v |= (ulong)data[p + i] << (8 * i);
                const float fractal = 0.000345436f;
                const ulong mask = (1 << 12) - 1;
                var a = ((int)(v & mask) - 2047) * fractal;
                var b = ((int)((v >> 12) & mask) - 2047) * fractal;
                var c = ((int)((v >> 24) & mask) - 2047) * fractal;
                var shift = (int)((v >> 36) & 3);
                var invert = ((v >> 38) & 1) != 0;
                return Assemble(a, b, c, shift, invert);
            }
            case 2: // THREECOMP48
            {
                var x = BitConverter.ToUInt16(data, p); var y = BitConverter.ToUInt16(data, p + 2); var z = BitConverter.ToUInt16(data, p + 4);
                var shift = ((y >> 14) & 2) | (x >> 15);
                var invert = (z >> 15) != 0;
                const float fractal = 0.000043161f;
                float C(ushort u) => ((u & 0x7FFF) - 0x3FFF) * fractal;
                return Assemble(C(x), C(y), C(z), shift, invert);
            }
            case 5:
                return new Vector4(BitConverter.ToSingle(data, p), BitConverter.ToSingle(data, p + 4), BitConverter.ToSingle(data, p + 8), BitConverter.ToSingle(data, p + 12));
            default:
                throw new NotSupportedException($"rotation quantization {quant}");
        }
    }

    // Three stored components plus the largest one, rebuilt and slotted in at `shift`.
    private static Vector4 Assemble(float a, float b, float c, int shift, bool invert)
    {
        var w = MathF.Sqrt(MathF.Max(0f, 1f - a * a - b * b - c * c));
        if (invert) w = -w;
        var parts = new List<float> { a, b, c };
        parts.Insert(shift, w);
        return new Vector4(parts[0], parts[1], parts[2], parts[3]);
    }

    // De Boor evaluation of the B-spline at `u` (in the block's frame units).
    private static Vector4 Evaluate(Channel c, float u)
    {
        var n = c.Points.Length - 1;
        var p = c.Degree;
        var U = c.Knots;
        if (n <= 0 || p == 0) return c.Points[Math.Clamp((int)u, 0, n)];
        int span;
        if (u >= U[n + 1]) span = n;
        else if (u <= U[p]) span = p;
        else
        {
            int lo = p, hi = n + 1, mid = (lo + hi) / 2;
            while (u < U[mid] || u >= U[mid + 1])
            {
                if (u < U[mid]) hi = mid; else lo = mid;
                mid = (lo + hi) / 2;
            }
            span = mid;
        }
        var d = new Vector4[p + 1];
        for (var j = 0; j <= p; j++) d[j] = c.Points[Math.Clamp(j + span - p, 0, n)];
        for (var r = 1; r <= p; r++)
        for (var j = p; j >= r; j--)
        {
            var i = j + span - p;
            var denom = U[Math.Min(i + p - r + 1, U.Length - 1)] - U[Math.Clamp(i, 0, U.Length - 1)];
            var alpha = denom == 0 ? 0 : (u - U[Math.Clamp(i, 0, U.Length - 1)]) / denom;
            d[j] = (1 - alpha) * d[j - 1] + alpha * d[j];
        }
        return d[p];
    }

    private float F(ref int p) { var f = BitConverter.ToSingle(data, p); p += 4; return f; }
    private static int Align(int p, int a) => (p + a - 1) / a * a;
}
