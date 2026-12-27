using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using AnoMech.Multiplayer;
using AnoMech.Network;

namespace FluffySim.Web.Host;

// FluffySim's relay link over the page's own WebSocket (web/src/relay.ts). A browser can set no
// handshake headers, so the credentials RelayClient sends as X-AnoMech-* headers travel as
// WebSocket subprotocols (AnoMech.Relay's BrowserCredentials). Framing, greeting and message
// checks follow RelayClient's, whose static helpers can't be called here: its type initializer
// builds a SocketsHttpHandler, which a browser doesn't have.
internal sealed partial class WebRelay(string peerSecret) : IRelayConnection
{
    private static readonly Dictionary<int, WebRelay> Sockets = new();
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };
    private static int nextId;

    private readonly int id = ++nextId;
    private readonly Dictionary<Guid, TrafficBudget> budgets = new();
    private TaskCompletionSource<byte[]>? greeting;
    private bool connected, disposed, warnedCompressed;

    public bool IsConnected => connected;
    public bool IsEncrypted { get; private set; }
    public bool FellBackToUnencrypted => false;
    public IReadOnlySet<string> Capabilities { get; private set; } = new HashSet<string>();
    // Everything goes out as plain JSON: the browser build of .NET has no Brotli. Compressed frames
    // arriving are inflated by the page (relay.ts) before they get here.
    public bool SupportsCompression => false;
    public bool SupportsSenderIdentity => Capabilities.Contains("authenticatedIdentity");

    public event Action<MpMessage, bool, uint, Guid>? MessageReceived;
    public event Action<IReadOnlyList<Guid>>? PeersRemoved;
    public event Action<Exception?>? Disconnected;

    [JSImport("open", "relay")]
    private static partial void Open(int id, string url, string[] protocols);

    [JSImport("send", "relay")]
    private static partial bool Send(int id, byte[] data, bool binary);

    [JSImport("close", "relay")]
    private static partial void Close(int id);

    public async Task ConnectAsync(string relayUrl, string sessionCode, string? accessToken = null)
    {
        RelayStats.Reset();
        await ConnectCoreAsync(relayUrl, $"session/{Uri.EscapeDataString(sessionCode)}", accessToken, hosting: false);
    }

    public Task<string?> ConnectAndHostAsync(string relayUrl, string? accessToken = null)
    {
        RelayStats.Reset();
        return ConnectCoreAsync(relayUrl, "host", accessToken, hosting: true);
    }

    // A bare host name is taken as wss:// on 443, the deployed relay's address; a local relay
    // needs its ws:// URL typed out. A page served over https can't open ws:// at all.
    private static Uri Resolve(string relayUrl, string path)
    {
        var trimmed = relayUrl.Trim().TrimEnd('/');
        var at = trimmed.IndexOf("://", StringComparison.Ordinal);
        var url = at > 0
            ? trimmed[..at].ToLowerInvariant() switch { "https" => "wss", "http" => "ws", var s => s } + trimmed[at..]
            : "wss://" + trimmed;
        return new Uri($"{url}/{path}");
    }

    private async Task<string?> ConnectCoreAsync(string relayUrl, string path, string? accessToken, bool hosting)
    {
        try
        {
            var uri = Resolve(relayUrl, path);
            IsEncrypted = uri.Scheme == "wss";
            if (!string.IsNullOrEmpty(accessToken) && !IsEncrypted)
                throw new InvalidOperationException("A relay password is set, but this connection isn't encrypted (wss://) -- refusing to send it in plaintext.");
            var protocols = new List<string> { $"anomech.{RelayWire.Version}", $"anomech-secret.{peerSecret}" };
            if (!string.IsNullOrEmpty(accessToken)) protocols.Add($"anomech-token.{Convert.ToHexString(Encoding.UTF8.GetBytes(accessToken))}");
            greeting = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
            Sockets[id] = this;
            Open(id, uri.ToString(), protocols.ToArray());
            var answer = await greeting.Task.WaitAsync(TimeSpan.FromSeconds(10));
            var (code, capabilities) = ParseGreeting(answer, RelayWire.PeerId(peerSecret), hosting);
            Capabilities = capabilities;
            connected = true;
            return code;
        }
        catch (Exception e)
        {
            Console.WriteLine($"[WebRelay] Connect failed: {e.Message}");
            Shut();
            Disconnected?.Invoke(e is TimeoutException ? new TimeoutException("The relay didn't answer.") : e);
            return null;
        }
    }

    [JSExport]
    internal static void Received(int id, byte[] data, bool binary)
    {
        if (Sockets.TryGetValue(id, out var relay)) relay.OnFrame(data, binary);
    }

    [JSExport]
    internal static void Closed(int id, int code, string reason)
    {
        if (Sockets.Remove(id, out var relay)) relay.OnClosed(code, reason);
    }

    private void OnFrame(byte[] frame, bool binary)
    {
        RelayStats.RecordReceived(frame.Length);
        if (!connected)
        {
            if (greeting is { Task.IsCompleted: false } pending)
            {
                if (binary || frame.Length > 4096) pending.TrySetException(new RelaySessionRejectedException("The relay sent an invalid greeting."));
                else pending.TrySetResult(frame);
            }
            return;
        }
        if (!binary || frame.Length < RelayWire.PrefixBytes || frame[0] > 1 || frame[21] > 1) return;
        var isFromHost = frame[0] == 1;
        var connection = BitConverter.ToUInt32(frame, 1);
        var sender = new Guid(frame.AsSpan(5, 16));
        if (connection == 0 && sender == Guid.Empty)
        {
            ReadNotice(frame);
            return;
        }
        if (!budgets.TryGetValue(sender, out var budget))
        {
            if (budgets.Count >= 64) budgets.Clear();
            budgets[sender] = budget = isFromHost ? new TrafficBudget() : new TrafficBudget(RelayWire.PeerMessagesPerSecond, RelayWire.PeerBytesPerSecond);
        }
        MpMessage? message;
        if (frame[21] == 1)
        {
            if (!warnedCompressed) Console.WriteLine("[WebRelay] A message reached the sim still Brotli-compressed; relay.ts should have inflated it.");
            warnedCompressed = true;
            return;
        }
        try
        {
            var raw = RelayWire.Decode(frame[RelayWire.PrefixBytes..], frame[21] == 1, budget, isFromHost ? RelayWire.MaxMessageBytes : RelayWire.MaxPeerMessageBytes);
            RelayWire.Validate(raw, isFromHost, sender);
            message = JsonSerializer.Deserialize<MpMessage>(raw, JsonOptions);
        }
        catch (Exception e)
        {
            Console.WriteLine($"[WebRelay] Dropped a message from {sender}: {e.Message}");
            return;
        }
        if (message != null) Deliver(message, isFromHost, connection, sender);
    }

    // A guest sent back to the inn leaves with the next frame. What follows waits for that: entering the next
    // duty in the same frame, it would lose the new stay's replay to the end of the old one.
    private readonly Queue<(MpMessage Message, bool IsFromHost, uint Connection, Guid Sender)> held = new();
    private bool leaving;

    private void Deliver(MpMessage message, bool isFromHost, uint connection, Guid sender)
    {
        if (leaving)
        {
            held.Enqueue((message, isFromHost, connection, sender));
            return;
        }
        MessageReceived?.Invoke(message, isFromHost, connection, sender);
        leaving = isFromHost && message is EndMessage { ReturnedToInn: true };
    }

    // After every frame of a session.
    internal static void FrameDone()
    {
        foreach (var relay in Sockets.Values.ToList())
        {
            relay.leaving = false;
            while (!relay.leaving && relay.held.TryDequeue(out var next)) relay.Deliver(next.Message, next.IsFromHost, next.Connection, next.Sender);
        }
    }

    private sealed record RelayNotice(string? T, Guid[]? Removed);

    private void ReadNotice(byte[] frame)
    {
        try
        {
            var notice = JsonSerializer.Deserialize<RelayNotice>(frame.AsSpan(RelayWire.PrefixBytes), JsonOptions);
            if (notice?.T == RelayWire.NoticeType && notice.Removed is { Length: > 0 and <= 64 } removed) PeersRemoved?.Invoke(removed);
        }
        catch (JsonException) { }
    }

    private void OnClosed(int code, string reason)
    {
        if (greeting is { Task.IsCompleted: false } pending)
        {
            var text = string.IsNullOrEmpty(reason) ? "the relay closed the connection" : reason;
            pending.TrySetException(RelayWire.MovedTo(text) is { } movedTo
                ? new RelaySessionRejectedException("the session is on another server", movedTo)
                : code == 1006 ? new IOException(reason.Length > 0 ? reason : "Couldn't reach the relay.") : new RelaySessionRejectedException(text));
            return;
        }
        if (!connected) return;
        connected = false;
        Disconnected?.Invoke(code == 1000 ? null : new IOException($"The relay connection closed ({code}{(reason.Length > 0 ? ": " + reason : "")})."));
    }

    public Task SendAsync(MpMessage message)
    {
        if (!connected) return Task.CompletedTask;
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message, JsonOptions));
        if (Send(id, bytes, false)) RelayStats.RecordSent(bytes.Length);
        return Task.CompletedTask;
    }

    private sealed record RelayGreeting(int RelayVersion, string[]? Capabilities, string? SessionCode, Guid PeerId);

    private static (string? Code, IReadOnlySet<string> Capabilities) ParseGreeting(byte[] json, Guid expectedPeerId, bool hosting)
    {
        RelayGreeting? greeting;
        try { greeting = JsonSerializer.Deserialize<RelayGreeting>(json, JsonOptions); }
        catch (JsonException) { throw new RelaySessionRejectedException("The relay sent an invalid greeting."); }
        var capabilities = greeting?.Capabilities is { } caps ? new HashSet<string>(caps) : new HashSet<string>();
        if (greeting is null || greeting.RelayVersion != RelayWire.Version || !capabilities.Contains("authenticatedIdentity")
            || !capabilities.Contains("roomModeration") || greeting.PeerId != expectedPeerId
            || (hosting && string.IsNullOrEmpty(greeting.SessionCode)))
            throw new RelaySessionRejectedException("This relay doesn't match this FluffySim version.");
        return (greeting.SessionCode, capabilities);
    }

    public Task ModerateAsync(string operation, Guid peerId)
    {
        if (connected) Send(id, JsonSerializer.SerializeToUtf8Bytes(new { t = RelayWire.ControlType, Operation = operation, PeerId = peerId }), false);
        return Task.CompletedTask;
    }

    private void Shut()
    {
        connected = false;
        if (Sockets.Remove(id)) Close(id);
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        Shut();
    }
}
