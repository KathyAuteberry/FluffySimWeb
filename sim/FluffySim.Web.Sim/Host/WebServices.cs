using System.Reflection;
using Dalamud.Plugin.Services;

namespace FluffySim.Web.Host;

// Dalamud services the sim reaches through Plugin, stood in for the browser.
internal class NullService : DispatchProxy
{
    protected override object? Invoke(MethodInfo? method, object?[]? args)
        => method is { ReturnType.IsValueType: true } && method.ReturnType != typeof(void) ? Activator.CreateInstance(method.ReturnType) : null;
}

// Plugin.Log: warnings and errors go to the browser console and the in-page log.
internal class ConsoleLog : DispatchProxy
{
    public static readonly List<string> Pending = [];
    public static bool Verbose { get; set; }

    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        if (method is null) return null;
        var level = method.Name switch
        {
            nameof(IPluginLog.Warning) => "WARN",
            nameof(IPluginLog.Error) or nameof(IPluginLog.Fatal) => "ERROR",
            nameof(IPluginLog.Info) or nameof(IPluginLog.Information) => "INFO",
            _ => null,
        };
        if (level is null || args is null || args.Length == 0) return null;
        if (level == "INFO" && !Verbose) return null;
        var message = args.FirstOrDefault(a => a is string) as string ?? "";
        var exception = args.OfType<Exception>().FirstOrDefault();
        var line = $"[{level}] {message}{(exception is null ? "" : " " + exception)}";
        Console.WriteLine(line);
        lock (Pending) Pending.Add(line);
        return null;
    }
}

internal static class WebServices
{
    public static void Install()
    {
        AnoMech.Tests.DalamudServices.Install(nameof(AnoMech.Plugin.Log), DispatchProxy.Create<IPluginLog, ConsoleLog>());
        AnoMech.Tests.DalamudServices.Install(nameof(AnoMech.Plugin.ChatGui), DispatchProxy.Create<IChatGui, NullService>());
        AnoMech.Tests.DalamudServices.Install(nameof(AnoMech.Plugin.ToastGui), DispatchProxy.Create<IToastGui, NullService>());
        AnoMech.Tests.DalamudServices.Install(nameof(AnoMech.Plugin.PluginInterface), DispatchProxy.Create<Dalamud.Plugin.IDalamudPluginInterface, NullService>());
    }
}
