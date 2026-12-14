// Per-user Start menu identity for an unpackaged Windows desktop app.
// The standard WScript.Shell shortcut API cannot set System.AppUserModel.ID.
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

public static class AlektorShortcut {
    public const string AppId = "Alektor.Notify";

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct PropertyKey {
        public Guid Format;
        public uint Id;
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    struct PropVariant {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public IntPtr Text;
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore {
        void GetCount(out uint count);
        void GetAt(uint index, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        void SetValue(ref PropertyKey key, ref PropVariant value);
        void Commit();
    }

    [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant value);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern void SHChangeNotify(uint action, uint flags, string item, IntPtr unused);

    [DllImport("shell32.dll")]
    static extern int SHGetPropertyStoreForWindow(IntPtr window, ref Guid iid,
        [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);

    // Packaged and hosted windows may publish their own AppUserModelID.
    // Read just that one property. Never create or change a window property.
    public static string WindowAppId(IntPtr window) {
        var iid = typeof(IPropertyStore).GUID;
        IPropertyStore store;
        if (SHGetPropertyStoreForWindow(window, ref iid, out store) != 0 || store == null) return "";
        try {
            var key = new PropertyKey { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = 5 };
            PropVariant value;
            store.GetValue(ref key, out value);
            try {
                return value.Type == 31 ? Marshal.PtrToStringUni(value.Text) ?? "" : "";
            } finally { PropVariantClear(ref value); }
        } finally { Marshal.ReleaseComObject(store); }
    }

    public static bool Check(string file, bool repair) {
        var shellLink = Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"), true);
        if (shellLink == null) return false;
        var link = Activator.CreateInstance(shellLink);
        if (link == null) return false;
        try {
            var persist = (IPersistFile)link;
            persist.Load(file, repair ? 2 : 0);
            var store = (IPropertyStore)link;
            // PKEY_AppUserModel_ID, VT_LPWSTR.
            var key = new PropertyKey { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = 5 };
            PropVariant current;
            store.GetValue(ref key, out current);
            try {
                if (current.Type == 31 && Marshal.PtrToStringUni(current.Text) == AppId) return true;
            } finally { PropVariantClear(ref current); }
            if (!repair) return false;
            var value = new PropVariant { Type = 31, Text = Marshal.StringToCoTaskMemUni(AppId) };
            try {
                store.SetValue(ref key, ref value);
                // IShellLink persists its property store through IPersistFile.Save.
                persist.Save(file, true);
            } finally { PropVariantClear(ref value); }
        } finally { Marshal.FinalReleaseComObject(link); }
        SHChangeNotify(0x00002000, 0x0005, file, IntPtr.Zero); // UPDATEITEM, PATHW
        return Check(file, false);
    }
}
