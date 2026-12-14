using System.Buffers.Binary;
using System.IO.Pipes;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;

namespace Alektor.Sensor;

// Chrome and Edge launch this short-lived native messaging host only for the
// optional extension. The broker speaks newline-delimited local JSON. Browser
// messages use a four-byte little-endian length and must never go to stdout as text.
internal static class BrowserBridge
{
    internal const string Origin = "chrome-extension://iijnkhnhlcjoifhbdglecjlkkpjalggi/";
    public static async Task Run()
    {
        try
        {
            string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                ".alektor", "sensor-pipe");
            string nonce = File.ReadAllText(file);
            if (!Regex.IsMatch(nonce, @"\A[a-f0-9]{32}\z")) return;
            using var pipe = new NamedPipeClientStream(".", "Alektor-" + nonce, PipeDirection.InOut,
                PipeOptions.Asynchronous, TokenImpersonationLevel.Identification);
            await pipe.ConnectAsync(1200);
            await pipe.WriteAsync("{\"extension\":1}\n"u8.ToArray());
            using var reader = new StreamReader(pipe, Encoding.UTF8, false, 1024, true);
            // The broker sends its switch mask before accepting events.
            var output = Console.OpenStandardOutput();
            if (await reader.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(3)) is not { } first) return;
            await Send(output, first);
            await Task.WhenAny(Task.Run(() => Forward(Console.OpenStandardInput(), pipe)), Replies(reader, output));
        }
        catch (Exception ex) when (ex is IOException or TimeoutException or UnauthorizedAccessException) { }
    }

    internal static async Task Forward(Stream input, Stream pipe)
    {
        byte[] header = new byte[4];
        while (await input.ReadAtLeastAsync(header, 4, false) == 4)
        {
            int length = BinaryPrimitives.ReadInt32LittleEndian(header);
            if (length is < 2 or > 512) return;
            byte[] data = new byte[length + 1];
            await input.ReadExactlyAsync(data.AsMemory(0, length));
            if (Array.IndexOf(data, (byte)'\n') >= 0 || Array.IndexOf(data, (byte)'\r') >= 0) return;
            data[length] = (byte)'\n';
            await pipe.WriteAsync(data);
        }
    }

    internal static async Task Send(Stream output, string line)
    {
        byte[] data = Encoding.UTF8.GetBytes(line);
        byte[] header = new byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(header, data.Length);
        await output.WriteAsync(header);
        await output.WriteAsync(data);
        await output.FlushAsync();
    }

    private static async Task Replies(StreamReader reader, Stream output)
    {
        while (await reader.ReadLineAsync() is { Length: <= 256 } line) await Send(output, line);
    }
}
