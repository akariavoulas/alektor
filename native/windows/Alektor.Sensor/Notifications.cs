using Windows.ApplicationModel;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;

namespace Alektor.Sensor;

internal sealed class Notifications(Profiles profiles, Action<Observation> report, Action<Action> dispatch)
{
    public string Status { get; private set; } = "Unspecified";
    public string Permission { get; private set; } = "Unspecified";
    public string? ErrorCode { get; private set; }
    public string? Operation { get; private set; }
    private UserNotificationListener? listener;
    private ListenerPolicy policy = new();
    private FreshNotifications fresh = new(DateTimeOffset.UtcNow);
    private bool chat, code, subscribed, received, pending;

    internal static bool Identified
    {
        get { try { return Package.Current.Id.Name == "Alektor.Sensor"; } catch { return false; } }
    }

    // Only on a visible UI thread, never as part of background reconnection.
    public static async Task<string> Request()
    {
        if (!Identified) return "identity";
        try { return (await UserNotificationListener.Current.RequestAccessAsync()).ToString(); }
        catch { return "error"; }
    }

    private void Disconnect()
    {
        var old = listener;
        listener = null;
        bool detach = subscribed;
        subscribed = received = false;
        fresh = new(DateTimeOffset.UtcNow);
        if (old != null && detach)
        {
            try { old.NotificationChanged -= OnChange; }
            catch { /* The disconnected RPC server may no longer own the token. */ }
        }
    }

    public void Retry()
    {
        Disconnect();
        policy = new();
        Operation = ErrorCode = null;
        Status = "Unspecified";
    }

    private void Failure(string operation, Exception ex)
    {
        Disconnect();
        policy.Failed(Environment.TickCount64);
        Operation = operation;
        ErrorCode = $"0x{ex.HResult:X8}";
        Status = policy.Paused ? "paused" : "fallback";
    }

    private bool Allowed(UserNotificationListener current)
    {
        var access = current.GetAccessStatus();
        Permission = access.ToString();
        if (access == UserNotificationListenerAccessStatus.Allowed) return true;
        Disconnect();
        Status = Permission;
        Operation = ErrorCode = null;
        return false;
    }

    // State is confined to the WinForms thread. Only one snapshot may be in
    // flight. A switch change or a permission change invalidates its results.
    public void Refresh(bool watchChat, bool watchCode)
    {
        if (chat != watchChat || code != watchCode)
        {
            chat = watchChat;
            code = watchCode;
            fresh = new(DateTimeOffset.UtcNow);
            received = false;
        }
        if (!chat && !code)
        {
            if (listener != null) Disconnect();
            Status = "idle";
            return;
        }
        if (policy.Paused) { Status = "paused"; return; }
        if (pending || !policy.Due(Environment.TickCount64)) return;
        if (!Identified) { Status = Permission = "identity"; return; }
        string step = "current";
        try
        {
            listener ??= UserNotificationListener.Current;
            step = "access";
            if (!Allowed(listener)) return;
            if (policy.Polling)
            {
                _ = Poll(listener, fresh);
                return;
            }
            if (!subscribed)
            {
                step = "subscribe";
                listener.NotificationChanged += OnChange;
                subscribed = true;
            }
            Status = received ? "receiving" : "listening";
        }
        catch (Exception ex) { Failure(step, ex); }
    }

    private async Task Poll(UserNotificationListener current, FreshNotifications session)
    {
        pending = true;
        string step = "snapshot";
        try
        {
            var items = await current.GetNotificationsAsync(NotificationKinds.Toast).AsTask()
                .WaitAsync(TimeSpan.FromSeconds(8));
            if (session != fresh) return;
            step = "access";
            if (!Allowed(current)) return;
            var now = DateTimeOffset.UtcNow;
            foreach (var toast in items)
            {
                try
                {
                    if (session.Accept(toast.Id, toast.CreationTime, now)) Inspect(toast);
                }
                catch { /* One withdrawn toast must not invalidate the snapshot. */ }
            }
            policy.SnapshotSucceeded();
            Operation = ErrorCode = null;
            Status = received ? "polled" : "polling";
        }
        catch (Exception ex) { if (session == fresh) Failure(step, ex); }
        finally { pending = false; }
    }

    private void OnChange(UserNotificationListener sender, UserNotificationChangedEventArgs e)
    {
        if (e.ChangeKind != UserNotificationChangedKind.Added) return;
        uint id = e.UserNotificationId;
        dispatch(() => {
            if (!subscribed || listener == null) return;
            string step = "access";
            try
            {
                if (!Allowed(listener)) return;
                step = "read";
                var toast = listener.GetNotification(id);
                if (toast != null && fresh.Accept(id, toast.CreationTime, DateTimeOffset.UtcNow))
                    Inspect(toast);
            }
            catch (Exception ex) when (ex.HResult is unchecked((int)0x800706BE) or unchecked((int)0x803E0105))
            { Failure(step, ex); }
            catch { /* The app may already have withdrawn its notification. */ }
        });
    }

    private void Inspect(UserNotification toast)
    {
        var id = toast.AppInfo?.AppUserModelId;
        if (string.IsNullOrEmpty(id) || id == "Alektor.Notify") return;
        received = true;
        var app = profiles.FromToast(id);
        if (app == null || !(app.Channel == "chat" ? chat : code)) return;
        var binding = toast.Notification.Visual.GetBinding(KnownNotificationBindings.ToastGeneric);
        // Never serialize the binding or its text.
        string state = binding == null ? "unclassified" :
            Evidence.Toast(profiles, binding.GetTextElements().Select(item => item.Text));
        report(new(app.Id, state, "toast", Scope: toast.Id.ToString()));
    }
}
