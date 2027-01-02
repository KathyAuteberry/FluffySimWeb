namespace FluffySim.Web.Host;

// What a button is for; the page words and colours it.
public enum ButtonKind { Invulnerability, Mitigation, ShortMitigation, PartyMitigation, EnemyDebuff, Provoke, KnockbackImmunity, Sprint, Cleanse, Shield, Interrupt, Attack, LimitBreak }

public enum ButtonTarget { Self, Ally, Enemy }

// Ids: the action's forms from the highest level down; a duty gives the highest its level sync allows.
// Until: the last level it can be used at, where a later form does nothing in the sim.
// Status: what shows it is active, on the player or, for an ally's or enemy's, on them.
public sealed record HotbarAction(ButtonKind Kind, uint[] Ids, ushort Status, ButtonTarget Target = ButtonTarget.Self, int Charges = 1, int Until = 100);

// The buttons the page offers: only actions FluffySim itself resolves (Core/UserActions: JobActions,
// PracticeDefensiveActions, LocalProvokeHandler, LimitBreakHandler) and that a fight takes notice of.
// Kept free of FluffySim's types: tools/Extract compiles it too, for the icons.
public static class HotbarActions
{
    public const uint Attack = 7, Shot = 8;

    private static readonly HotbarAction Sprint = new(ButtonKind.Sprint, [3], 50);
    private static readonly HotbarAction ArmsLength = new(ButtonKind.KnockbackImmunity, [7548], 1209);
    private static readonly HotbarAction Surecast = new(ButtonKind.KnockbackImmunity, [7559], 160);
    public const uint HeadGrazeId = 7551;
    private static readonly HotbarAction HeadGraze = new(ButtonKind.Interrupt, [HeadGrazeId], 0, ButtonTarget.Enemy);
    private static readonly HotbarAction Esuna = new(ButtonKind.Cleanse, [7568], 0, ButtonTarget.Ally);
    private static readonly HotbarAction[] TankRole =
    [
        new(ButtonKind.Mitigation, [7531], 1191),                          // Rampart
        new(ButtonKind.EnemyDebuff, [7535], 1193, ButtonTarget.Enemy),     // Reprisal
        new(ButtonKind.Provoke, [7533], 0, ButtonTarget.Enemy),
        ArmsLength, Sprint,
        new(ButtonKind.Interrupt, [7538], 0, ButtonTarget.Enemy),          // Interject
    ];

    private static readonly Dictionary<byte, HotbarAction[]> Jobs = new()
    {
        [19] =
        [
            new(ButtonKind.Invulnerability, [30], 82),                     // Hallowed Ground
            new(ButtonKind.ShortMitigation, [25746, 3542], 2674),          // Holy Sheltron
            new(ButtonKind.ShortMitigation, [7382], 1174, ButtonTarget.Ally), // Intervention
            new(ButtonKind.Mitigation, [36920, 17], 3829),                 // Guardian
            new(ButtonKind.Mitigation, [22], 77),                          // Bulwark
            new(ButtonKind.PartyMitigation, [3540], 1362),                 // Divine Veil
            .. TankRole,
        ],
        [21] =
        [
            new(ButtonKind.Invulnerability, [43], 409),                    // Holmgang
            new(ButtonKind.ShortMitigation, [25751, 3551], 2678),          // Bloodwhetting
            new(ButtonKind.ShortMitigation, [16464], 1858, ButtonTarget.Ally), // Nascent Flash
            new(ButtonKind.Mitigation, [36923, 44], 3832),                 // Damnation
            new(ButtonKind.Mitigation, [40], 87),                          // Thrill of Battle
            new(ButtonKind.PartyMitigation, [7388], 1457),                 // Shake It Off
            new(ButtonKind.KnockbackImmunity, [7389], 2663),               // Inner Release: Inner Strength
            .. TankRole,
        ],
        [32] =
        [
            new(ButtonKind.Invulnerability, [3638], 810),                  // Living Dead
            new(ButtonKind.ShortMitigation, [7393], 1178, ButtonTarget.Ally), // The Blackest Night
            new(ButtonKind.ShortMitigation, [25754], 2682, ButtonTarget.Ally, 2), // Oblation
            new(ButtonKind.Mitigation, [36927, 3636], 3835),               // Shadowed Vigil
            new(ButtonKind.Mitigation, [3634], 746),                       // Dark Mind
            new(ButtonKind.PartyMitigation, [16471], 1894),                // Dark Missionary
            .. TankRole,
        ],
        [37] =
        [
            new(ButtonKind.Invulnerability, [16152], 1836),                // Superbolide
            new(ButtonKind.ShortMitigation, [25758, 16161], 2683, ButtonTarget.Ally), // Heart of Corundum
            new(ButtonKind.Mitigation, [36935, 16148], 3838),              // Great Nebula
            new(ButtonKind.Mitigation, [16140], 1832),                     // Camouflage
            new(ButtonKind.PartyMitigation, [16160], 1839),                // Heart of Light
            .. TankRole,
        ],
        [24] = [new(ButtonKind.PartyMitigation, [16536], 3985), Esuna, Surecast, Sprint], // Temperance
        // Succor becomes Concitation at level 96, which the sim doesn't know.
        [28] = [new(ButtonKind.Shield, [185], 297, ButtonTarget.Ally), new(ButtonKind.Shield, [186], 297, Until: 95), Esuna, Surecast, Sprint],
        [33] = [Esuna, Surecast, Sprint],
        // Likewise Eukrasian Prognosis II.
        [40] = [new(ButtonKind.Shield, [24291], 2607, ButtonTarget.Ally), new(ButtonKind.Shield, [24292], 2609, Until: 95), Esuna, Surecast, Sprint],
        [23] = [new(ButtonKind.PartyMitigation, [7405], 1934), new(ButtonKind.Cleanse, [3561], 0, ButtonTarget.Ally), ArmsLength, Sprint, HeadGraze],
        [31] = [new(ButtonKind.PartyMitigation, [16889], 1951), ArmsLength, Sprint, HeadGraze],
        [38] = [new(ButtonKind.PartyMitigation, [16012], 1826), ArmsLength, Sprint, HeadGraze],
    };

    private static readonly HotbarAction[] Melee = [ArmsLength, Sprint], Caster = [Surecast, Sprint];

    // The jobs each seat may bring, in PartyRole order; the first is the seat's usual one.
    public static readonly byte[][] JobsOfSeat =
    [
        [21, 19, 32, 37], [19, 21, 32, 37], [24, 33], [28, 40],
        [22, 20, 30, 34, 39, 41], [20, 22, 30, 34, 39, 41], [23, 31, 38], [25, 27, 35, 42],
    ];

    public static HotbarAction[] Of(byte job)
        => Jobs.TryGetValue(job, out var own) ? own : job is 25 or 27 or 35 or 42 ? Caster : Melee;

    public static IEnumerable<uint> AllIds
        => Jobs.Values.Append(Melee).Append(Caster).SelectMany(b => b).SelectMany(a => a.Ids).Append(Attack).Append(Shot).Distinct().Order();

    // Each button's form at a duty's level, and what it puts on someone.
    public static IEnumerable<(uint Id, uint Status)> At(int level, Func<uint, int> learnedAt)
        => Jobs.Values.Append(Melee).Append(Caster).SelectMany(b => b).Where(b => level <= b.Until)
            .Select(b => (b.Ids.FirstOrDefault(i => learnedAt(i) <= level), (uint)b.Status)).Where(b => b.Item1 != 0).Distinct();
}
