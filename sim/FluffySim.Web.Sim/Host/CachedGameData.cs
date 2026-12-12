using System.Collections.Concurrent;
using System.Reflection;
using AnoMech.Core.Native.Interfaces;

namespace FluffySim.Web.Host;

// The test suite's sheet reader parses a CSV row on every lookup; rows never change, so each
// answer is kept. Interpreted WebAssembly makes the re-parse cost several milliseconds a frame.
internal class CachedGameData : DispatchProxy
{
    private IGameData inner = null!;
    private readonly ConcurrentDictionary<string, object?> answers = new();

    public static IGameData Wrap(IGameData inner)
    {
        var proxy = Create<IGameData, CachedGameData>();
        ((CachedGameData)(object)proxy).inner = inner;
        return proxy;
    }

    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        if (method is null) return null;
        if (method.ReturnType == typeof(void)) return method.Invoke(inner, args);
        var key = args is null || args.Length == 0 ? method.Name : method.Name + "|" + string.Join("|", args.Select(a => a?.ToString()));
        return answers.GetOrAdd(key, _ => method.Invoke(inner, args));
    }
}
