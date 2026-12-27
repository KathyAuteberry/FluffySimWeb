// What the compiled FluffySim sources still name of the plugin parts FluffySim.Sources.props leaves out.
namespace AnoMech.Windows;

internal sealed class ConfigWindow(Plugin plugin) : Dalamud.Interface.Windowing.Window($"Settings##{plugin.GetHashCode()}"), IDisposable
{
    public override void Draw() { }
    public void Dispose() { }
}
