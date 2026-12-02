// The Win32 calls the Windows app needs and .NET Framework does not wrap (kit: portable/windows, F-170): the Job Object
// that ends the server with the app, the window's frame and its moves, the global shortcut, foreground rights, the
// taskbar's overlay icon, the Downloads folder. Each caller fails soft: a call that fails leaves that feature off.
using System;
using System.Runtime.InteropServices;

namespace MiaDesktop
{
  static class Native
  {
    // Messages and codes
    public const int WM_NCCALCSIZE = 0x0083;
    public const int WM_NCHITTEST = 0x0084;
    public const int WM_NCLBUTTONDOWN = 0x00A1;
    public const int WM_SYSCOMMAND = 0x0112;
    public const int WM_HOTKEY = 0x0312;
    public const int WM_QUERYENDSESSION = 0x0011;
    public const int WM_ENDSESSION = 0x0016;
    public const int WM_DPICHANGED = 0x02E0;
    public const int HTCAPTION = 2;
    public const int HTTOP = 12;
    public const int SM_CYFRAME = 33;
    public const int SM_CXPADDEDBORDER = 92;
    public const int VK_LBUTTON = 0x01, VK_RBUTTON = 0x02;
    public const int MF_STRING = 0x0;
    public const int MF_SEPARATOR = 0x800;
    public const uint SWP_FRAMECHANGED = 0x0020, SWP_NOMOVE = 0x0002, SWP_NOSIZE = 0x0001, SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010;
    public const int ASFW_ANY = -1;

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct NCCALCSIZE_PARAMS
    {
      public RECT Rgrc0, Rgrc1, Rgrc2;
      public IntPtr LpPos;
    }

    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")] public static extern IntPtr SendMessageText(IntPtr hWnd, int msg, IntPtr wParam, string lParam);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int processId);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetSystemMenu(IntPtr hWnd, bool revert);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool AppendMenu(IntPtr menu, int flags, IntPtr id, string text);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hWnd, int attr, ref int value, int size);

    // The Job Object: Node and whatever it starts (Claude Code) end when the app's handle closes, however the app ends
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
      public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
      public uint LimitFlags;
      public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
      public uint ActiveProcessLimit;
      public UIntPtr Affinity;
      public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS { public ulong a, b, c, d, e, f; }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
      public JOBOBJECT_BASIC_LIMIT_INFORMATION Basic;
      public IO_COUNTERS Io;
      public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool CloseHandle(IntPtr handle);

    /// <summary>A job whose processes all end when its last handle closes (the app's end, a crash or a kill included);
    /// IntPtr.Zero if Windows refused one</summary>
    public static IntPtr KillOnCloseJob()
    {
      var job = CreateJobObject(IntPtr.Zero, null);
      if (job == IntPtr.Zero) return IntPtr.Zero;
      var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
      info.Basic.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
      return SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref info, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION))) ? job : IntPtr.Zero;
    }

    // The Downloads folder (not in Environment.SpecialFolder)
    static readonly Guid FOLDERID_Downloads = new Guid("374DE290-123F-4565-9164-39C4925E467B");
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token, out IntPtr path);

    public static string DownloadsFolder()
    {
      try
      {
        if (SHGetKnownFolderPath(FOLDERID_Downloads, 0, IntPtr.Zero, out var p) == 0)
        {
          var s = Marshal.PtrToStringUni(p);
          Marshal.FreeCoTaskMem(p);
          if (!string.IsNullOrEmpty(s)) return s;
        }
      }
      catch { /* below */ }
      return System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
    }

    // The taskbar button's overlay icon (ITaskbarList3), the Dock badge's counterpart
    [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ITaskbarList3
    {
      void HrInit();
      void AddTab(IntPtr hwnd);
      void DeleteTab(IntPtr hwnd);
      void ActivateTab(IntPtr hwnd);
      void SetActiveAlt(IntPtr hwnd);
      void MarkFullscreenWindow(IntPtr hwnd, [MarshalAs(UnmanagedType.Bool)] bool fullscreen);
      void SetProgressValue(IntPtr hwnd, ulong completed, ulong total);
      void SetProgressState(IntPtr hwnd, int flags);
      void RegisterTab(IntPtr tab, IntPtr mdi);
      void UnregisterTab(IntPtr tab);
      void SetTabOrder(IntPtr tab, IntPtr before);
      void SetTabActive(IntPtr tab, IntPtr mdi, uint reserved);
      void ThumbBarAddButtons(IntPtr hwnd, uint count, IntPtr buttons);
      void ThumbBarUpdateButtons(IntPtr hwnd, uint count, IntPtr buttons);
      void ThumbBarSetImageList(IntPtr hwnd, IntPtr images);
      void SetOverlayIcon(IntPtr hwnd, IntPtr icon, [MarshalAs(UnmanagedType.LPWStr)] string description);
      void SetThumbnailTooltip(IntPtr hwnd, [MarshalAs(UnmanagedType.LPWStr)] string tip);
      void SetThumbnailClip(IntPtr hwnd, IntPtr clip);
    }

    [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090"), ClassInterface(ClassInterfaceType.None)]
    public class TaskbarList { }

    [DllImport("user32.dll")] static extern int GetSystemMetricsForDpi(int index, uint dpi);

    /// <summary>The frame's thickness at the top of a maximized window, which Windows puts off screen, at the window's
    /// DPI (GetSystemMetricsForDpi: Windows 10 1607 and later)</summary>
    public static int MaximizedTopInset(int dpi)
    {
      try { return GetSystemMetricsForDpi(SM_CYFRAME, (uint)dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, (uint)dpi); }
      catch (EntryPointNotFoundException) { return GetSystemMetrics(SM_CYFRAME) + GetSystemMetrics(SM_CXPADDEDBORDER); }
    }
  }
}
