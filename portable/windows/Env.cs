// Where the Windows app finds its parts (installed, or unpacked by the single exe), the person's preferences, its own log,
// and how a self-test run differs (kit: portable/windows, F-170). Names nothing of an app: the name is the executable's
// file name ("<Name>.exe", as the installer and the single exe write it), so the same source builds any MIA app, and a
// variant ("<Name> 0.5") is another app with its own folders, as on the Mac.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;

namespace MiaDesktop
{
  static class Env
  {
    /// <summary>The app's name: its executable's file name</summary>
    public static readonly string AppName = Path.GetFileNameWithoutExtension(Assembly.GetEntryAssembly()?.Location ?? "MIA");
    /// <summary>The folder the installer put the app in: the executable, desktop\ (the bridge and the look), app\ (the
    /// package: Node, the server's code, settings.env with the secrets)</summary>
    public static readonly string InstallDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
    /// <summary>%APPDATA%\&lt;name&gt;: the person's settings.env, the data folder, start.log (start.mjs's MIA_PORTABLE_HOME),
    /// and the app's own preferences (desktop.json), log (desktop.log) and lock (.lock)</summary>
    public static readonly string SupportDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), AppName);
    /// <summary>%LOCALAPPDATA%\&lt;name&gt;\WebView2: the window's cookies and cache, outside the installed folder (an update
    /// replaces that one) and outside the roaming profile</summary>
    public static readonly string WebDataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), AppName, "WebView2");
    /// <summary>%LOCALAPPDATA%\&lt;name&gt;\app when the program runs from a build's folder directly under it (the single
    /// exe unpacks each build there, launcher.nsi), else null: an installed copy. Settings offers Remove App Files only
    /// then. Policy.RemovalTargets decides, as for the removal itself</summary>
    public static readonly string UnpackedRoot = RemovalTargets(false).FirstOrDefault();
    public static string LogFile => Path.Combine(SupportDir, "start.log");
    public static string HostLog => Path.Combine(SupportDir, "desktop.log");
    public static string SettingsFile => Path.Combine(SupportDir, "settings.env");
    public static string PrefsFile => Path.Combine(SupportDir, "desktop.json");

    /// <summary>The package (app\ with start.mjs), or null in a build with no server inside</summary>
    public static string PackageDir
    {
      get
      {
        var dir = Path.Combine(InstallDir, "app");
        return File.Exists(Path.Combine(dir, "start.mjs")) ? dir : null;
      }
    }

    /// <summary>Remove App Files' folders for this program (none for an installed copy); with alsoData the settings, the
    /// data and the window's sign-in too</summary>
    public static string[] RemovalTargets(bool alsoData) => Policy.RemovalTargets(InstallDir,
      Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
      Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), AppName, alsoData);

    /// <summary>A file of portable/desktop, installed in desktop\</summary>
    public static string DesktopFile(string name)
    {
      try { return File.ReadAllText(Path.Combine(InstallDir, "desktop", name), Encoding.UTF8); } catch { return null; }
    }

    /// <summary>The self-test: where its report goes. In a self-test the app takes no focus, posts no notification
    /// (recorded instead), registers no shortcut, opens nothing outside itself (recorded) and saves exports to a
    /// temporary folder.</summary>
    public static readonly string SelfTestReport = Environment.GetEnvironmentVariable("MIA_DESKTOP_SELFTEST");
    public static bool IsSelfTest => !string.IsNullOrEmpty(SelfTestReport);
    /// <summary>An address to show instead of starting the server (the self-test's harness): in a self-test only, http
    /// on the loopback only</summary>
    public static Uri OverrideUrl
    {
      get
      {
        if (!IsSelfTest) return null;
        var v = Environment.GetEnvironmentVariable("MIA_DESKTOP_URL");
        return Uri.TryCreate(v ?? "", UriKind.Absolute, out var u) && u.Scheme == "http" && (u.Host == "127.0.0.1" || u.Host == "[::1]") ? u : null;
      }
    }

    static readonly object logLock = new object();

    /// <summary>The app's own log (desktop.log): what it did, never an address (a sign-in's carries a code, rule 3),
    /// a page's text or a setting's value. Kept under 1 MB: the older half goes.</summary>
    public static void Log(string line)
    {
      try
      {
        lock (logLock)
        {
          Directory.CreateDirectory(SupportDir);
          var f = new FileInfo(HostLog);
          if (f.Exists && f.Length > 1_000_000)
          {
            var keep = File.ReadAllText(HostLog);
            File.WriteAllText(HostLog, keep.Substring(keep.Length / 2));
          }
          File.AppendAllText(HostLog, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + " " + line + Environment.NewLine);
        }
      }
      catch { /* a log that cannot be written stops nothing */ }
    }
  }

  /// <summary>The person's preferences, in desktop.json in the app's folder; the Settings window edits them. Written
  /// whole through a temporary file, as the app's other files are.</summary>
  static class Prefs
  {
    public const string NotifyAnswers = "notifyAnswers";
    public const string TaskbarBadge = "taskbarBadge";
    public const string RestoreLastPage = "restoreLastPage";
    public const string QuickAskShortcut = "quickAskShortcut";
    public const string PageZoom = "pageZoom";
    public const string StandardTitleBar = "standardTitleBar";
    public const string WindowBounds = "windowBounds";
    public const string WindowMaximized = "windowMaximized";
    public const string HideNoticeShown = "hideNoticeShown";

    static readonly Dictionary<string, object> defaults = new Dictionary<string, object>
    {
      { NotifyAnswers, true },
      { TaskbarBadge, true },
      { RestoreLastPage, true },
      { QuickAskShortcut, HotKeys.DefaultChoice },
      { PageZoom, 1.0 },
      { StandardTitleBar, false },
      { WindowMaximized, false },
      { HideNoticeShown, false },
    };
    static Dictionary<string, object> values;
    public static event Action Changed;

    static Dictionary<string, object> Values
    {
      get
      {
        if (values != null) return values;
        values = new Dictionary<string, object>();
        try
        {
          if (File.Exists(Env.PrefsFile) && new JavaScriptSerializer().DeserializeObject(File.ReadAllText(Env.PrefsFile, Encoding.UTF8)) is Dictionary<string, object> read)
            values = read;
        }
        catch (Exception e) { Env.Log("preferences unreadable, defaults used: " + e.GetType().Name); }
        return values;
      }
    }

    public static object Get(string key) => Values.TryGetValue(key, out var v) && v != null ? v : (defaults.TryGetValue(key, out var d) ? d : null);
    public static bool Bool(string key) => Get(key) is bool b && b;
    public static string Str(string key) => Get(key) as string ?? "";
    public static double Num(string key)
    {
      var v = Get(key);
      try { return v == null ? 0 : Convert.ToDouble(v, CultureInfo.InvariantCulture); } catch { return 0; }
    }

    public static void Set(string key, object value, bool notify = true)
    {
      Values[key] = value;
      try
      {
        Directory.CreateDirectory(Env.SupportDir);
        var tmp = Env.PrefsFile + ".tmp";
        File.WriteAllText(tmp, new JavaScriptSerializer().Serialize(Values), new UTF8Encoding(false));
        if (File.Exists(Env.PrefsFile)) File.Replace(tmp, Env.PrefsFile, null);
        else File.Move(tmp, Env.PrefsFile);
      }
      catch (Exception e) { Env.Log("preferences not saved: " + e.GetType().Name); }
      if (notify) Changed?.Invoke();
    }
  }
}
