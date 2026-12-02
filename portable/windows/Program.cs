// The Windows app's entry point (kit: portable/windows, F-170): one copy per data folder, Start with Windows pointed at
// the running build, then the window (MainForm.cs says what the app does), and at the end Remove App Files' clean-up if
// the person asked for it. Any error nobody caught goes to desktop.log and to a message that names it.
using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace MiaDesktop
{
  static class Program
  {
    static FileStream lockFile;
    static EventWaitHandle showWindow;
    /// <summary>Remove App Files (Settings): the folders to remove once this process has ended, or null</summary>
    public static string[] RemoveAtQuit;

    [STAThread]
    static int Main()
    {
      Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
      Application.ThreadException += (_, e) => Fatal(e.Exception);
      AppDomain.CurrentDomain.UnhandledException += (_, e) => Fatal(e.ExceptionObject as Exception);
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Env.Log("start: " + Env.AppName + " " + Version());

      // One copy per data folder: the copy holding the folder's lock runs; any other asks it to show its window (a
      // hidden one too), gives it the right to come forward, and ends. Only "held by another" yields: a folder where
      // no lock can be taken runs as before (F-160's rule, on Windows' file sharing)
      // The event exists before the lock is taken, so a copy started a moment after the first always finds it
      showWindow = new EventWaitHandle(false, EventResetMode.AutoReset, EventName());
      switch (TakeLock())
      {
        case LockResult.HeldByAnother:
          // Windows lets a lock go when its process ends, however it ends: the holder runs, and shows its window
          Native.AllowSetForegroundWindow(Native.ASFW_ANY);
          showWindow.Set();
          Env.Log("start: another copy runs; asked it to show its window");
          return 0;
        case LockResult.Unavailable:
          Env.Log("start: no lock to be had in " + Env.SupportDir + ": running without one");
          break;
      }
      // A hand-over that came before this copy's window: it shows itself anyway
      showWindow.Reset();
      // The copy that runs, never one that hands over: an existing Start with Windows now starts this build, whose
      // folder a newer build's clean-up will not remove while it runs
      if (!Env.IsSelfTest) SettingsForm.FollowStartWithWindows();

      using (var form = new MainForm())
      {
        var watcher = new Thread(() =>
        {
          while (showWindow.WaitOne())
          {
            // Before the window has a handle there is nothing to show yet (it shows itself); after it is gone, nothing
            if (form.IsDisposed) return;
            if (!form.IsHandleCreated) continue;
            try { form.BeginInvoke((Action)(() => form.ShowWindow(null))); } catch (InvalidOperationException) { if (form.IsDisposed) return; }
          }
        }) { IsBackground = true, Name = "show-window" };
        watcher.Start();
        Application.Run(form);
      }
      if (RemoveAtQuit != null) StartRemoval(RemoveAtQuit);
      Env.Log("end");
      return 0;
    }

    /// <summary>Remove App Files: a hidden PowerShell, started in %TEMP% (never in a folder it removes), waits for this
    /// process to end, then removes the folders (Policy.RemovalCommand). Where a PC blocks PowerShell they stay, and the
    /// log says so: the README tells how to remove them by hand. No path is logged.</summary>
    static void StartRemoval(string[] paths)
    {
      var args = Policy.RemovalCommand(Process.GetCurrentProcess().Id, paths);
      if (args == null) { Env.Log("remove app files: refused, nothing removed"); return; }
      var shell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
      try
      {
        using (Process.Start(new ProcessStartInfo(shell, args) { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden, WorkingDirectory = Path.GetTempPath() }))
          Env.Log("remove app files: " + paths.Length + " folder(s), removed once this process ends");
      }
      catch (Exception e)
      {
        Env.Log("remove app files: PowerShell did not start (" + e.GetType().Name + "): the folders stay, remove them by hand");
      }
    }

    enum LockResult { Taken, HeldByAnother, Unavailable }

    /// <summary>&lt;support folder&gt;\.lock opened with no sharing, held for the app's life; Windows lets it go when the
    /// process ends, however it ends</summary>
    static LockResult TakeLock()
    {
      try
      {
        Directory.CreateDirectory(Env.SupportDir);
        lockFile = new FileStream(Path.Combine(Env.SupportDir, ".lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        return LockResult.Taken;
      }
      catch (IOException e) when ((e.HResult & 0xFFFF) == 32 || (e.HResult & 0xFFFF) == 33)
      {
        // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
        return LockResult.HeldByAnother;
      }
      catch
      {
        return LockResult.Unavailable;
      }
    }

    /// <summary>The event a later copy sets to have the earlier one show its window: one per data folder (its path's
    /// hash), in this sign-in session only. It carries nothing else.</summary>
    static string EventName()
    {
      using (var sha = SHA256.Create())
      {
        var hash = sha.ComputeHash(Encoding.UTF8.GetBytes(Env.SupportDir.ToLowerInvariant()));
        return "Local\\mia-desktop-" + BitConverter.ToString(hash, 0, 12).Replace("-", "").ToLowerInvariant() + "-show";
      }
    }

    public static string Version()
    {
      var v = System.Reflection.Assembly.GetEntryAssembly()?.GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false);
      return v != null && v.Length > 0 ? ((System.Reflection.AssemblyInformationalVersionAttribute)v[0]).InformationalVersion : "";
    }

    static int fatalShown;

    /// <summary>An error nobody caught: logged, and said once, with the log's place</summary>
    static void Fatal(Exception e)
    {
      Env.Log("error: " + (e == null ? "unknown" : e.GetType().FullName + ": " + e.Message + "\n" + e.StackTrace));
      if (Env.IsSelfTest || Interlocked.Exchange(ref fatalShown, 1) == 1) return;
      try
      {
        MessageBox.Show(Env.AppName + " met an error it did not expect: " + (e?.Message ?? "unknown") + "\n\nThe details are in " + Env.HostLog + ".", Env.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
      }
      catch { /* no UI left */ }
      finally { Interlocked.Exchange(ref fatalShown, 0); }
    }
  }
}
