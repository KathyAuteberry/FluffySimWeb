using System.Reflection;
static class Probe
{
    public static void Dump(string typeName)
    {
        var t = typeof(Lumina.GameData).Assembly.GetTypes().Where(x => x.FullName!.EndsWith(typeName)).ToList();
        foreach (var type in t)
        {
            Console.WriteLine($"== {type.FullName}");
            foreach (var m in type.GetMembers(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly))
                Console.WriteLine("  " + m);
        }
    }
}
