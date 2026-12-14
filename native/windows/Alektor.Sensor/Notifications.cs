using Windows.ApplicationModel;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;

namespace Alektor.Sensor;

internal sealed class Notifications(Profiles profiles, Action<Observation> report)
{
    public string Status { get; private set; } = "Unspecified";
    public string Permission { get; private set; } = "Unspecified";
    public string? ErrorCode { get; private set; }
    public string? Operation { get; private set; }
    private ListenerPolicy policy = new();
    private FreshNotifications fresh = new(DateTimeOffset.UtcNow);
    private int mask;
    private bool pending, observed;

    internal static bool Identified
    {
        get
        {
            try
            {
                var id = Package.Current.Id;
                return id.Name == "Alektor.Sensor" && AppInfo.Current.AppUserModelId == id.FamilyName + "!Sensor";
            }
            catch { return false; }
        }
    }

    // Consent must be requested on the visible STA. Reads do not require a UI.
    public static async Task<string> Request()
    {
        if (!Identified) return "identity";
        try { return (await UserNotificationListener.Current.RequestAccessAsync()).ToString(); }
        catch { return "error"; }
    }

    public void Retry()
    {
        fresh = new(DateTimeOffset.UtcNow);
        observed = false;
        policy = new();
        Operation = ErrorCode = null;
        Status = "Unspecified";
    }

    public void Refresh(bool watchChat, bool watchCode)
    {
        int enabled = (watchChat ? 1 : 0) | (watchCode ? 2 : 0);
        if (enabled != mask)
        {
            mask = enabled;
            Retry();
        }
        if (mask == 0) { Status = "idle"; return; }
        if (pending || !policy.Due(Environment.TickCount64)) return;
        if (!Identified) { Status = Permission = "identity"; return; }
        _ = Poll(fresh, mask);
    }

    // NotificationChanged can bring down the notification platform on some
    // desktop hosts (RPC_S_CALL_FAILED / WPN_E_PLATFORM_UNAVAILABLE). Never
    // subscribe before taking a snapshot or reuse that failed RPC connection.
    // Read and release WinRT objects on the thread pool. Only fixed labels,
    // timestamps and notification IDs cross back to the WinForms STA.
    private sealed record Item(uint Id, DateTimeOffset Created, Observation? Event);
    private async Task Poll(FreshNotifications session, int enabled)
    {
        pending = true;
        string step = "current", access = "Unspecified";
        try
        {
            var results = await Task.Run(async () => {
                var listener = UserNotificationListener.Current;
                step = "access";
                access = listener.GetAccessStatus().ToString();
                var batch = new List<Item>();
                if (access != "Allowed") return batch;
                step = "snapshot";
                using var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(8));
                var items = await listener.GetNotificationsAsync(NotificationKinds.Toast)
                    .AsTask(cancel.Token).ConfigureAwait(false);
                step = "access";
                access = listener.GetAccessStatus().ToString();
                if (access != "Allowed") return batch;
                step = "read";
                var now = DateTimeOffset.UtcNow;
                foreach (var toast in items)
                {
                    try
                    {
                        var created = toast.CreationTime;
                        if (!session.Candidate(toast.Id, created, now)) continue;
                        var id = toast.AppInfo?.AppUserModelId;
                        if (string.IsNullOrEmpty(id) || id == "Alektor.Notify") continue;
                        Observation? item = null;
                        if (profiles.FromToast(id) != null || WebToast.Browser(id) != null)
                        {
                            var binding = toast.Notification.Visual.GetBinding(KnownNotificationBindings.ToastGeneric);
                            if (binding != null)
                                item = WebToast.Classify(profiles, id, binding.GetTextElements().Select(t => t.Text),
                                    toast.Id.ToString(), enabled);
                        }
                        batch.Add(new(toast.Id, created, item));
                    }
                    catch { /* An app can withdraw one toast during enumeration. */ }
                }
                return batch;
            }).WaitAsync(TimeSpan.FromSeconds(10));
            if (session != fresh) return;
            Permission = access;
            policy.SnapshotSucceeded();
            Operation = ErrorCode = null;
            if (access != "Allowed") { Status = access; observed = false; fresh = new(DateTimeOffset.UtcNow); return; }
            Status = observed ? "polled" : "polling";
            foreach (var item in results)
                if (session.Accept(item.Id, item.Created, DateTimeOffset.UtcNow))
                {
                    observed = true;
                    Status = "polled";
                    if (item.Event != null) report(item.Event);
                }
        }
        catch (Exception ex)
        {
            if (session != fresh) return;
            fresh = new(DateTimeOffset.UtcNow);
            observed = false;
            policy.Failed(Environment.TickCount64);
            Permission = access;
            Operation = step;
            ErrorCode = $"0x{ex.HResult:X8}";
            Status = policy.Paused ? "paused" : "fallback";
        }
        finally { pending = false; }
    }
}
