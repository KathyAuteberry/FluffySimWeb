using System.Buffers.Binary;

// What a shared group does to some of its pieces without end: rings that turn, platforms that float.
// The scene header's sixth field leads to a table whose field at 32 leads to the group's actions; one of type 5
// lists its pieces (an instance id byte each) and holds a shift, a turn (radians) and a scale: whether it
// is on, how far on each axis, and the frames it takes.
// UNVERIFIED: 30 frames a second; the two numbers after the frames are the curve (1 eased) and the way (1 back and
// forth, 2 unknown); the piece moves in its own axes. What starts a motion is unread: they run from the start.
sealed record GroupMotion(float[] Frame, GroupMotion.Part Shift, GroupMotion.Part Turn, GroupMotion.Part Scale)
{
    public sealed record Part(bool On, float[] By, int Frames, int Curve, int Way);

    private const int Scene = 20;

    public static Dictionary<uint, GroupMotion> Of(byte[] d)
    {
        int I(int at) => at >= 0 && at + 4 <= d.Length ? BinaryPrimitives.ReadInt32LittleEndian(d.AsSpan(at)) : 0;
        float F(int at) => BitConverter.Int32BitsToSingle(I(at));
        Part Read(int at) => new(I(at) != 0, [F(at + 4), F(at + 8), F(at + 12)], I(at + 20), I(at + 28), I(at + 32));
        var found = new Dictionary<uint, GroupMotion>();
        if (I(Scene + 20) == 0) return found;
        var table = Scene + I(Scene + 20);
        if (I(table + 32) == 0) return found;
        var list = table + I(table + 32);
        for (var n = 0; n < I(list + 4); n++)
        {
            var action = list + I(list);
            action += I(action + n * 4);
            if (I(action) != 5) continue;
            var motion = new GroupMotion([], Read(action + I(action + 32)), Read(action + I(action + 36)), Read(action + I(action + 40)));
            if (!motion.Shift.On && !motion.Turn.On && !motion.Scale.On) continue;
            for (var k = 0; k < I(action + 20); k++) found[d[action + I(action + 16) + k]] = motion;
        }
        return found;
    }
}
