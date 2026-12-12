using System.Numerics;
using AnoMech.Core.Game;
using AnoMech.Core.Native.Interfaces;

namespace FluffySim.Web.Host;

// The field markers the sim placed, world space, for the page to draw.
internal sealed class WebWaymarks : IWaymarks
{
    public IReadOnlyList<(WaymarkSlot Slot, Vector3 Position)> Placed { get; private set; } = [];

    public bool Place(IReadOnlyList<(WaymarkSlot Slot, Vector3 Position)> markers)
    {
        Placed = markers.ToList();
        return true;
    }

    public void ClearAll() => Placed = [];
}
