using Windows.ApplicationModel;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;

namespace Alektor.Sensor;

internal sealed class Notifications(Profiles profiles, Action<Observation> report)
{
    public string Status { get; private set; } = "Unspecified";
    public string Permission { get; private set; } = "Unspecified";
    public string? ErrorCode { get; private set; }
    private UserNotificationListener? listener;
    private volatile bool chat, code;
    private volatile bool subscribed, received;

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

    public void Refresh(bool watchChat, bool watchCode)
    {
        chat = watchChat;
        code = watchCode;
        ErrorCode = null;
        if (!Identified) { Status = Permission = "identity"; return; }
        Permission = "error";
        try
        {
            listener ??= UserNotificationListener.Current;
            var access = listener.GetAccessStatus();
            Permission = access.ToString();
            bool enable = (chat || code) && access == UserNotificationListenerAccessStatus.Allowed;
            if (enable != subscribed)
            {
                if (enable) listener.NotificationChanged += OnChange;
                else listener.NotificationChanged -= OnChange;
                subscribed = enable;
                received = false;
            }
            Status = subscribed ? (received ? "receiving" : "listening") : Permission;
        }
        catch (Exception ex)
        {
            Status = "error";
            ErrorCode = $"0x{ex.HResult:X8}";
        }
    }

    private void OnChange(UserNotificationListener sender, UserNotificationChangedEventArgs e)
    {
        if (!subscribed || e.ChangeKind != UserNotificationChangedKind.Added) return;
        try
        {
            if (sender.GetAccessStatus() != UserNotificationListenerAccessStatus.Allowed) return;
            var toast = sender.GetNotification(e.UserNotificationId);
            if (toast == null) return;
            var id = toast.AppInfo?.AppUserModelId;
            if (id == "Alektor.Notify") return;
            // Confirms a live callback even when an app has no supported profile.
            // No app identity or text is retained for these unclassified callbacks.
            received = true;
            var app = profiles.FromToast(id);
            if (app == null || !(app.Channel == "chat" ? chat : code)) return;
            var binding = toast.Notification.Visual.GetBinding(KnownNotificationBindings.ToastGeneric);
            // Classify exact, localized status labels. Never serialize the binding or its text.
            string state = binding == null ? "unclassified" :
                Evidence.Toast(profiles, binding.GetTextElements().Select(item => item.Text));
            report(new(app.Id, state, "toast", Scope: toast.Id.ToString()));
        }
        catch { /* The sender may withdraw its toast before the callback runs. */ }
    }
}
