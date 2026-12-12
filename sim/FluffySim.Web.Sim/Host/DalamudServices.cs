using System.Reflection;

namespace AnoMech.Tests;

// The linked test fakes install Plugin's Dalamud services through this; the web host fills them
// with its own stand-ins (see WebServices).
internal static class DalamudServices
{
    internal static void Install(string property, object service)
        => typeof(AnoMech.Plugin).GetProperty(property, BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Static)!.SetValue(null, service);
}
