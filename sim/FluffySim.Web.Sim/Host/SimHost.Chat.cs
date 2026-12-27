using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using AnoMech.Multiplayer;

namespace FluffySim.Web.Host;

// The session's chat for the page (web/src/chat.ts), which asks for news several times a second.
public static partial class SimHost
{
    // Counts what the page was told of; a mute or its end can change lines the page already has.
    private static int chatStamp, chatMutedAt;
    private static string chatSaid = "";

    // "" when nothing has changed since `stamp`. `after`: the page's newest line. `shown`: the player can see the lines.
    // Asked for rather than put in Frame's snapshots, which the page may skip.
    [JSExport]
    public static string ChatNews(int stamp, int after, bool shown)
    {
        var chat = multiplayer!.Chat;
        if (shown) chat.MarkRead();
        var state = ChatState();
        if (state != chatSaid)
        {
            chatSaid = state;
            chatStamp++;
        }
        if (stamp == chatStamp) return "";
        var all = stamp < chatMutedAt;
        return Written(w =>
        {
            w.WriteStartObject();
            w.WriteNumber("stamp", chatStamp);
            w.WriteBoolean("all", all);
            w.WritePropertyName("state");
            w.WriteRawValue(state);
            w.WriteStartArray("lines");
            foreach (var line in chat.Lines)
            {
                if (!all && line.Id <= after) continue;
                w.WriteStartObject();
                w.WriteNumber("id", line.Id);
                w.WriteString("sender", line.Sender);
                w.WriteString("name", line.Name);
                w.WriteString("seat", line.Seat);
                w.WriteString("text", line.Text);
                w.WriteNumber("at", line.At.ToUnixTimeMilliseconds());
                w.WriteBoolean("own", line.Own);
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        });
    }

    // Everything but the lines, of which it names the first and the last.
    private static string ChatState()
    {
        var mp = multiplayer!;
        var lines = mp.Chat.Lines;
        return Written(w =>
        {
            w.WriteStartObject();
            w.WriteString("status", mp.ChatStatus.ToString());
            w.WriteBoolean("host", mp.IsHost);
            w.WriteNumber("max", ChatText.MaxLength);
            w.WriteNumber("unread", mp.Chat.Unread);
            w.WriteNumber("first", lines.Count > 0 ? lines[0].Id : 0);
            w.WriteNumber("last", lines.Count > 0 ? lines[^1].Id : 0);
            WriteLinesThat(w, "sending", lines, ChatDelivery.Sending);
            WriteLinesThat(w, "lost", lines, ChatDelivery.NotDelivered);
            w.WriteStartArray("others");
            foreach (var (peer, name) in mp.Session.Names)
            {
                if (peer == mp.MyPeerId) continue;
                w.WriteStartObject();
                w.WriteString("id", peer);
                w.WriteString("name", name);
                w.WriteString("seat", mp.SeatLabelOf(peer));
                w.WriteBoolean("muted", mp.Chat.IsMuted(peer));
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        });
    }

    private static void WriteLinesThat(Utf8JsonWriter w, string name, IReadOnlyList<ChatLine> lines, ChatDelivery fared)
    {
        w.WriteStartArray(name);
        foreach (var line in lines)
            if (line.Own && multiplayer!.Chat.DeliveryOf(line) == fared) w.WriteNumberValue(line.Id);
        w.WriteEndArray();
    }

    // A ChatSendResult's name.
    [JSExport]
    public static string ChatSend(string text) => multiplayer!.SendChat(text).ToString();

    [JSExport]
    public static void ChatMute(string member, bool muted)
    {
        multiplayer!.Chat.SetMuted(Guid.Parse(member), muted);
        chatMutedAt = ++chatStamp;
    }

    private static string Written(Action<Utf8JsonWriter> write)
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream)) write(w);
        return Encoding.UTF8.GetString(stream.ToArray());
    }
}
