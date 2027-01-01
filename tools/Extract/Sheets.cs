using System.Globalization;
using System.Text;
using Lumina;
using Lumina.Excel;
using S = Lumina.Excel.Sheets;

// The game sheets the simulator reads, as the CSVs FluffySim's sheet reader expects: only the
// columns it (and the page's own Status reader) looks up, named as in xivapi/ffxiv-datamining.
// Lumina.Excel 7.5 still calls ModelChara.Radius and Status.ExclusionGroup "Unknown0".
static class Sheets
{
    public static void Run(GameData game, string outDir)
    {
        var dir = Path.Combine(outDir, "sheets");
        Directory.CreateDirectory(dir);
        var written = 0;
        void Write<T>(params (string Name, Func<T, object> Value)[] columns) where T : struct, IExcelRow<T>
        {
            var csv = new StringBuilder("#");
            foreach (var c in columns) csv.Append(',').Append(c.Name);
            csv.Append('\n');
            var rows = 0;
            foreach (var row in game.GetExcelSheet<T>()!)
            {
                csv.Append(row.RowId);
                foreach (var c in columns) csv.Append(',').Append(Text(c.Value(row)));
                csv.Append('\n');
                rows++;
            }
            if (rows == 0) throw new InvalidDataException($"the {typeof(T).Name} sheet is empty");
            File.WriteAllText(Path.Combine(dir, typeof(T).Name + ".csv"), csv.ToString());
            written++;
        }

        Write<S.Action>(("Name", r => r.Name), ("Omen", r => r.Omen.RowId), ("OmenAlt", r => r.OmenAlt.RowId), ("Cast100ms", r => r.Cast100ms), ("Recast100ms", r => r.Recast100ms),
            ("CastType", r => r.CastType), ("EffectRange", r => r.EffectRange), ("XAxisModifier", r => r.XAxisModifier), ("ActionCategory", r => r.ActionCategory.RowId),
            ("AttackType", r => (int)r.AttackType.RowId), ("Aspect", r => r.Aspect), ("ClassJobLevel", r => r.ClassJobLevel), ("ClassJobCategory", r => r.ClassJobCategory.RowId),
            ("CooldownGroup", r => r.CooldownGroup), ("AdditionalCooldownGroup", r => r.AdditionalCooldownGroup), ("CanTargetSelf", r => r.CanTargetSelf),
            ("CanTargetParty", r => r.CanTargetParty), ("TargetArea", r => r.TargetArea), ("IsPlayerAction", r => r.IsPlayerAction), ("IsPvP", r => r.IsPvP), ("Range", r => r.Range));
        Write<S.BNpcBase>(("Scale", r => r.Scale), ("ModelChara", r => r.ModelChara.RowId));
        Write<S.BNpcName>(("Singular", r => r.Singular));
        Write<S.CharaMakeCustomize>(("FeatureID", r => r.FeatureID));
        Write<S.CharaMakeType>([("Race", r => r.Race.RowId), ("Tribe", r => r.Tribe.RowId), ("Gender", r => r.Gender), .. CharaMakeMenus()]);
        Write<S.ClassJob>(("Abbreviation", r => r.Abbreviation), ("LimitBreak1", r => r.LimitBreak1.RowId), ("LimitBreak2", r => r.LimitBreak2.RowId), ("LimitBreak3", r => r.LimitBreak3.RowId));
        Write<S.ClassJobCategory>([.. typeof(S.ClassJobCategory).GetProperties().Where(p => p.PropertyType == typeof(bool) && p.Name.Length == 3)
            .Select(p => (p.Name, (Func<S.ClassJobCategory, object>)(r => p.GetValue(r)!)))]);
        Write<S.ContentFinderCondition>(("ClassJobLevelSync", r => r.ClassJobLevelSync), ("TerritoryType", r => r.TerritoryType.RowId));
        Write<S.Knockback>(("Distance", r => r.Distance), ("Speed", r => r.Speed), ("Direction", r => r.Direction));
        Write<S.ModelChara>(("Type", r => r.Type), ("Model", r => r.Model), ("Radius", r => r.Unknown0));
        Write<S.ModelSkeleton>(("Radius", r => r.Radius));
        Write<S.Omen>(("Path", r => r.Path));
        Write<S.Status>(("Name", r => r.Name), ("Description", r => r.Description), ("Icon", r => r.Icon), ("LockMovement", r => r.LockMovement), ("LockActions", r => r.LockActions),
            ("LockControl", r => r.LockControl), ("MaxStacks", r => r.MaxStacks), ("ParamEffect", r => r.ParamEffect), ("CanDispel", r => r.CanDispel),
            ("ExclusionGroup", r => r.Unknown0), ("Transfiguration", r => r.Transfiguration));
        Write<S.TerritoryType>(("ContentFinderCondition", r => r.ContentFinderCondition.RowId));
        Write<S.Transformation>(("BNpcName", r => r.BNpcName.RowId));
        Write<S.Weather>();
        Console.WriteLine($"sheets: {written}");
    }

    private static IEnumerable<(string, Func<S.CharaMakeType, object>)> CharaMakeMenus()
    {
        for (var menu = 0; menu < 28; menu++)
        {
            var m = menu;
            yield return ($"CharaMakeStruct[{m}].Menu", r => r.CharaMakeStruct[m].Menu.RowId);
            yield return ($"CharaMakeStruct[{m}].Customize", r => r.CharaMakeStruct[m].Customize);
            for (var i = 0; i < 100; i++)
            {
                var n = i;
                yield return ($"CharaMakeStruct[{m}].SubMenuParam[{n}]", r => r.CharaMakeStruct[m].SubMenuParam[n]);
            }
        }
    }

    private static string Text(object value)
    {
        var text = value switch { float f => f.ToString("R", CultureInfo.InvariantCulture), IFormattable f => f.ToString(null, CultureInfo.InvariantCulture), _ => value.ToString() ?? "" };
        return text.AsSpan().IndexOfAny(",\"\r\n") < 0 ? text : $"\"{text.Replace("\"", "\"\"")}\"";
    }
}
