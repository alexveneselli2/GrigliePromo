// The Windows app's decisions that need no window (kit: portable/windows, F-170): which page is the app's, what a
// navigation, a new window, a download or another scheme may do, the port in settings.env, the zoom's floor, the room
// the caption buttons take, whether the page has a sidebar and approvals (its menus), Start with Windows' value, Remove
// App Files' folders and command, and JavaScript literals for the calls into the page. No WinForms, no WebView2: the
// build runs these on Linux (tests/PolicyTests.cs) before the app is compiled. The rules are the Mac app's (F-160), moved
// to WebView2's events: the page on screen decides, never the address being loaded, and a load the app's own address
// started keeps its redirects (the sign-in: /auth/login to Strategy, then to the company's page) in the window.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace MiaDesktop
{
  public enum NavAction { Allow, Cancel, OpenOutside }

  /// <summary>What the window knows of its navigations: the page on screen (as committed), the load the app's own
  /// address started (its id, while under way), and the latest address of each navigation id (redirects update it).
  /// WebView2's Source changes when a navigation starts, so the committed page comes from here (F-170).</summary>
  public sealed class NavState
  {
    readonly Dictionary<ulong, Uri> latest = new Dictionary<ulong, Uri>();
    public Uri App { get; set; }
    public Uri Committed { get; private set; }
    public ulong? AppLoad { get; private set; }

    public bool IsApp(Uri url) => Policy.SameOrigin(url, App);
    /// <summary>The next new load is the app's own doing (its Home, a retry), never a link the person clicked</summary>
    public bool HostNext { get; set; }
    public bool OnApp => IsApp(Committed);

    /// <summary>NavigationStarting, before the decision</summary>
    public NavAction Starting(ulong id, Uri target, bool redirected, bool userInitiated)
    {
      if (!redirected && HostNext)
      {
        HostNext = false;
        userInitiated = false;
      }
      var action = Policy.Decide(this, id, target, redirected, userInitiated);
      if (action != NavAction.Allow) return action;
      latest[id] = target;
      // A new load (not a redirect of one under way): the app's own address keeps its redirects until it commits
      if (!redirected) AppLoad = IsApp(target) ? id : (ulong?)null;
      return action;
    }

    /// <summary>ContentLoading: the navigation's page is now the one on screen</summary>
    public Uri Commit(ulong id, Uri fallback)
    {
      Committed = latest.TryGetValue(id, out var u) ? u : fallback;
      latest.Remove(id);
      if (AppLoad == id) AppLoad = null;
      // Ids the engine never committed (a cancelled or failed load) do not pile up
      if (latest.Count > 64) latest.Clear();
      return Committed;
    }

    /// <summary>The address a navigation under way has reached (its last redirect), for a "did not answer" retry</summary>
    public Uri Pending(ulong id) => latest.TryGetValue(id, out var u) ? u : null;

    /// <summary>NavigationCompleted without a commit (failed, cancelled, a download): that load is over</summary>
    public void Ended(ulong id)
    {
      latest.Remove(id);
      if (AppLoad == id) AppLoad = null;
    }

    /// <summary>A fragment change on the page on screen (SourceChanged, not a new document)</summary>
    public void SameDocument(Uri url)
    {
      if (url != null && Policy.SameOrigin(url, Committed)) Committed = url;
    }
  }

  public static class Policy
  {
    public static readonly string[] Inside = { "http", "https", "about", "blob", "data" };
    public static readonly string[] OutsideApps = { "mailto", "tel" };

    /// <summary>The same scheme, host and port (the default port counted)</summary>
    public static bool SameOrigin(Uri a, Uri b)
    {
      if (a == null || b == null || !a.IsAbsoluteUri || !b.IsAbsoluteUri) return false;
      return string.Equals(a.Scheme, b.Scheme, StringComparison.OrdinalIgnoreCase)
        && string.Equals(a.Host, b.Host, StringComparison.OrdinalIgnoreCase)
        && a.Port == b.Port;
    }

    /// <summary>The origin as location.origin writes it: an IPv6 host in brackets, no default port</summary>
    public static string OriginText(Uri u)
    {
      var host = u.Host;
      if (host.Contains(":") && !host.StartsWith("[")) host = "[" + host + "]";
      return u.Scheme + "://" + host + (u.IsDefaultPort ? "" : ":" + u.Port.ToString(CultureInfo.InvariantCulture));
    }

    /// <summary>A blob: URL's own origin (blob:http://127.0.0.1:3000/uuid), else the URL itself</summary>
    public static Uri BlobOrigin(Uri u)
    {
      if (u == null || !string.Equals(u.Scheme, "blob", StringComparison.OrdinalIgnoreCase)) return u;
      return Uri.TryCreate(u.OriginalString.Substring(5), UriKind.Absolute, out var inner) ? inner : null;
    }

    /// <summary>A main-frame navigation (F-160's rules):
    /// - another app (mail, phone) only from a link the person clicked on the app's own pages; any other scheme never;
    /// - a link from the app's page to another site opens in the browser, unless it is a redirect of the load the app's
    ///   own address started (the sign-in), which stays in the window with all its redirects;
    /// - everything else stays: the sign-in's own pages keep their links and forms, the app its own pages.</summary>
    public static NavAction Decide(NavState s, ulong id, Uri target, bool redirected, bool userInitiated)
    {
      if (target == null || !target.IsAbsoluteUri) return NavAction.Allow;
      var scheme = target.Scheme.ToLowerInvariant();
      if (!Inside.Contains(scheme))
        return OutsideApps.Contains(scheme) && userInitiated && !redirected && s.OnApp ? NavAction.OpenOutside : NavAction.Cancel;
      if (redirected && s.AppLoad == id) return NavAction.Allow;
      if (userInitiated && !redirected && s.OnApp && !s.IsApp(target) && scheme.StartsWith("http")) return NavAction.OpenOutside;
      return NavAction.Allow;
    }

    /// <summary>A page asks for a new window: the app's own pages, and a sign-in page's pop-up, open in the window; a
    /// link from the app's pages to another site opens in the browser</summary>
    public static NavAction NewWindow(NavState s, Uri target)
    {
      if (target == null || !target.IsAbsoluteUri) return NavAction.Cancel;
      var scheme = target.Scheme.ToLowerInvariant();
      if (scheme != "http" && scheme != "https") return OutsideApps.Contains(scheme) && s.OnApp ? NavAction.OpenOutside : NavAction.Cancel;
      return s.IsApp(target) || !s.OnApp ? NavAction.Allow : NavAction.OpenOutside;
    }

    /// <summary>What may leave the app for the system: http, https, mailto and tel, nothing else</summary>
    public static bool MayOpenOutside(Uri u) => u != null && u.IsAbsoluteUri && new[] { "http", "https", "mailto", "tel" }.Contains(u.Scheme.ToLowerInvariant());

    /// <summary>A download (the pages' exports): only from the app's own page on screen, from its own origin</summary>
    public static bool MayDownload(NavState s, Uri source) => s.OnApp && s.IsApp(BlobOrigin(source));

    /// <summary>A plain file name in Downloads, not taken on disk nor promised to a download under way: no folder part,
    /// no leading dot, none of Windows' reserved characters or names ("name 2.csv" when "name.csv" is taken)</summary>
    public static string DownloadPath(string dir, string suggested, Func<string, bool> taken)
    {
      var name = (suggested ?? "").Replace('\\', '/');
      name = name.Substring(name.LastIndexOf('/') + 1);
      name = Regex.Replace(name, "[<>:\"|?*\\x00-\\x1f]", "-").Trim().TrimEnd('.', ' ');
      name = name.TrimStart('.');
      if (name.Length == 0) name = "download";
      var stem = Path.GetFileNameWithoutExtension(name);
      if (Regex.IsMatch(stem, "^(con|prn|aux|nul|com[0-9]|lpt[0-9])$", RegexOptions.IgnoreCase)) name = "_" + name;
      var ext = Path.GetExtension(name);
      var basePart = name.Substring(0, name.Length - ext.Length);
      var path = Path.Combine(dir, name);
      for (var n = 2; taken(path); n++) path = Path.Combine(dir, basePart + " " + n.ToString(CultureInfo.InvariantCulture) + ext);
      return path;
    }

    static readonly Regex PortLine = new Regex("^\\s*(?:export\\s+)?PORT\\s*=\\s*(?:\"(\\d+)\"|'(\\d+)'|(\\d+))\\s*(?:#.*)?$");

    /// <summary>PORT as dotenv reads it (export, spaces around =, quotes, an inline comment); the file's last one</summary>
    public static int? PortIn(string text)
    {
      if (text == null) return null;
      int? found = null;
      foreach (var line in text.Split('\n'))
      {
        var m = PortLine.Match(line.TrimEnd('\r'));
        if (!m.Success) continue;
        for (var g = 1; g <= 3; g++)
          if (m.Groups[g].Success && int.TryParse(m.Groups[g].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var p) && p >= 1 && p <= 65535) found = p;
      }
      return found;
    }

    static readonly Regex LoggedLine = new Regex(": http://127\\.0\\.0\\.1:(\\d+)\\s*$", RegexOptions.Multiline);

    /// <summary>The address the server wrote in its log (src/web/main.ts: "&lt;name&gt;: http://127.0.0.1:&lt;port&gt;"), the last one</summary>
    public static int? LoggedPort(string log)
    {
      if (log == null) return null;
      var all = LoggedLine.Matches(log.Replace("\r", ""));
      return all.Count == 0 ? (int?)null : int.Parse(all[all.Count - 1].Groups[1].Value, CultureInfo.InvariantCulture);
    }

    /// <summary>The zoom, in tenths, from 80% (below it the brand would slide under the caption buttons) to 300%</summary>
    public static double ClampZoom(double z)
    {
      if (double.IsNaN(z) || z <= 0) return 1;
      return Math.Min(3, Math.Max(0.8, Math.Round(z * 10) / 10));
    }

    /// <summary>The caption buttons' room on the right of the top bar, in the page's CSS pixels: the buttons are
    /// `buttons` logical pixels wide whatever the zoom, a CSS pixel is `zoom` logical pixels</summary>
    public static int InsetRight(int buttons, double zoom) => (int)Math.Ceiling(buttons / ClampZoom(zoom));

    /// <summary>A value as JavaScript source (JSON is JavaScript): strings, numbers, booleans, null, and dictionaries
    /// and lists of them. U+2028 and U+2029 escaped, as JSON allows them raw and old JavaScript did not.</summary>
    public static string Js(object value)
    {
      var b = new StringBuilder();
      Write(b, value);
      return b.ToString();
    }

    static void Write(StringBuilder b, object v)
    {
      switch (v)
      {
        case null: b.Append("null"); break;
        case string s: Str(b, s); break;
        case bool x: b.Append(x ? "true" : "false"); break;
        case int i: b.Append(i.ToString(CultureInfo.InvariantCulture)); break;
        case long l: b.Append(l.ToString(CultureInfo.InvariantCulture)); break;
        case double d: b.Append(double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture)); break;
        case System.Collections.IDictionary map:
          b.Append('{');
          var first = true;
          foreach (System.Collections.DictionaryEntry e in map)
          {
            if (!first) b.Append(',');
            first = false;
            Str(b, Convert.ToString(e.Key, CultureInfo.InvariantCulture));
            b.Append(':');
            Write(b, e.Value);
          }
          b.Append('}');
          break;
        case System.Collections.IEnumerable list:
          b.Append('[');
          var firstItem = true;
          foreach (var item in list)
          {
            if (!firstItem) b.Append(',');
            firstItem = false;
            Write(b, item);
          }
          b.Append(']');
          break;
        default: Str(b, Convert.ToString(v, CultureInfo.InvariantCulture)); break;
      }
    }

    static void Str(StringBuilder b, string s)
    {
      b.Append('"');
      foreach (var c in s)
      {
        switch (c)
        {
          case '"': b.Append("\\\""); break;
          case '\\': b.Append("\\\\"); break;
          case '\n': b.Append("\\n"); break;
          case '\r': b.Append("\\r"); break;
          case '\t': b.Append("\\t"); break;
          case '<': b.Append("\\u003c"); break;
          default:
            if (c < 0x20 || c == '\u2028' || c == '\u2029') b.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
            else b.Append(c);
            break;
        }
      }
      b.Append('"');
    }

    /// <summary>A host for a title or a dialog ("login.microsoftonline.com says:"), never a full address: a sign-in's
    /// address may carry an authorization code (rule 3)</summary>
    public static string HostOf(Uri u) => u != null && u.IsAbsoluteUri && !string.IsNullOrEmpty(u.Host) ? u.Host : "A page";

    /// <summary>The notification's text: generic, a count at most (it stays in the system's notification centre)</summary>
    public static string AnswerBody(int pending)
    {
      var body = "Your answer is ready.";
      if (pending == 1) body += " One draft waits for your approval.";
      else if (pending > 1) body += " " + pending.ToString(CultureInfo.InvariantCulture) + " drafts wait for your approval.";
      return body;
    }

    /// <summary>The badge's text on the taskbar overlay: the count, "9+" above nine, nothing at zero</summary>
    public static string BadgeText(int pending) => pending <= 0 ? null : pending > 9 ? "9+" : pending.ToString(CultureInfo.InvariantCulture);

    /// <summary>A route of the shell's own (#/…), as Shell.command("go") takes it</summary>
    public static bool IsRoute(string r) => r != null && Regex.IsMatch(r, "^#/[\\w\\-/.%]*$");

    /// <summary>The page draws a sidebar to toggle: false only when the shell's navigation says layout "top" (the top
    /// menu). A missing navigation or field, or one of another type, means a sidebar, as a shell that sends no layout has
    /// one</summary>
    public static bool HasSidebar(IDictionary<string, object> nav) =>
      !(nav != null && nav.TryGetValue("layout", out var v) && v is string s && s == "top");

    /// <summary>The app has drafts to approve: false only when the shell's navigation says approvals false. A missing
    /// navigation or field, or one of another type, means approvals, as a shell that sends no such field has them</summary>
    public static bool HasApprovals(IDictionary<string, object> nav) =>
      !(nav != null && nav.TryGetValue("approvals", out var v) && v is bool b && !b);

    /// <summary>Start with Windows: the Run value (HKCU, named after the app) that starts this program, its path quoted</summary>
    public static string RunValue(string exe) => "\"" + exe + "\"";

    /// <summary>Start with Windows across builds: what to write so that an existing Run value starts the running program,
    /// or null to leave it as it is (no value: the person never turned it on, and a start never does; or it already
    /// starts this program, in any letter case). The single exe's newer build removes an older build's folder, so each
    /// start points the value at itself</summary>
    public static string RepointRunValue(string current, string exe)
    {
      if (current == null || string.IsNullOrEmpty(exe)) return null;
      var wanted = RunValue(exe);
      return string.Equals(current.Trim(), wanted, StringComparison.OrdinalIgnoreCase) ? null : wanted;
    }

    static readonly Regex PlainName = new Regex("^[^\\\\/:*?\"<>|\\x00-\\x1f]+$");

    /// <summary>A folder name Windows keeps as written: no separator or reserved character, no space at either end, no
    /// trailing dot (Windows drops it), no "..", so never "." or ".."</summary>
    static bool IsFolderName(string s) =>
      s != null && PlainName.IsMatch(s) && s.Trim() == s && !s.EndsWith(".", StringComparison.Ordinal) && s.IndexOf("..", StringComparison.Ordinal) < 0;

    /// <summary>A Windows folder as text, with no trailing backslash: "/" read as "\", rooted at a drive (C:\…) or a
    /// share (\\server\share\…), every part a plain folder name; null otherwise, and for any "..". Never Path.Combine or
    /// Path.GetFullPath: the tests run on Linux, where both differ from Windows'</summary>
    static string WindowsFolder(string path)
    {
      if (string.IsNullOrEmpty(path) || path.IndexOf("..", StringComparison.Ordinal) >= 0) return null;
      var p = path.Replace('/', '\\');
      string root, rest;
      var minParts = 0;
      if (Regex.IsMatch(p, "^[A-Za-z]:\\\\")) { root = p.Substring(0, 2); rest = p.Substring(3); }
      else if (p.StartsWith("\\\\", StringComparison.Ordinal)) { root = "\\"; rest = p.Substring(2); minParts = 2; }
      else return null;
      rest = rest.TrimEnd('\\');
      var parts = rest.Length == 0 ? new string[0] : rest.Split('\\');
      if (parts.Length < minParts || parts.Any(s => !IsFolderName(s))) return null;
      var b = new StringBuilder(root);
      foreach (var s in parts) b.Append('\\').Append(s);
      return b.ToString();
    }

    static bool SameOrUnder(string path, string folder) =>
      string.Equals(path, folder, StringComparison.OrdinalIgnoreCase) || path.StartsWith(folder + "\\", StringComparison.OrdinalIgnoreCase);

    /// <summary>Remove App Files: the folders to remove, or none. Only when the program runs from a build's folder
    /// directly under &lt;localAppData&gt;\&lt;name&gt;\app (the single exe's unpack), never for an installed copy:
    /// - &lt;localAppData&gt;\&lt;name&gt;\app, every build;
    /// - with alsoData, &lt;appData&gt;\&lt;name&gt; (settings.env, data, the logs) and &lt;localAppData&gt;\&lt;name&gt;\WebView2 (the
    ///   window's sign-in), which an installed copy shares.
    /// Windows paths as text: backslashes or slashes, any letter case, a trailing backslash; none at all for a "..", a
    /// path not rooted at a drive or a share, a name that is not a plain folder name, or a folder that would hold
    /// &lt;localAppData&gt; or &lt;appData&gt; themselves. Env.UnpackedRoot asks this too.</summary>
    public static string[] RemovalTargets(string installDir, string localAppData, string appData, string name, bool alsoData)
    {
      var none = new string[0];
      var local = WindowsFolder(localAppData);
      var roaming = WindowsFolder(appData);
      var dir = WindowsFolder(installDir);
      if (local == null || roaming == null || dir == null || !IsFolderName(name)) return none;
      var builds = local + "\\" + name + "\\app";
      if (!dir.StartsWith(builds + "\\", StringComparison.OrdinalIgnoreCase)) return none;
      // The build's own folder (its key), one level down: never a folder deeper or the builds' folder itself
      if (!IsFolderName(dir.Substring(builds.Length + 1))) return none;
      var targets = new List<string> { builds };
      if (alsoData)
      {
        targets.Add(roaming + "\\" + name);
        targets.Add(local + "\\" + name + "\\WebView2");
      }
      // An odd profile where one base folder sits inside the other app's folder: nothing, rather than a whole profile
      if (targets.Any(t => SameOrUnder(local, t) || SameOrUnder(roaming, t))) return none;
      return targets.ToArray();
    }

    /// <summary>A PowerShell string literal: single quotes, every single-quote character doubled (PowerShell also ends a
    /// literal at the typographic ones, U+2018 to U+201B)</summary>
    static string PsLiteral(string s)
    {
      var b = new StringBuilder("'");
      foreach (var c in s)
      {
        b.Append(c);
        if (c == '\'' || c == '\u2018' || c == '\u2019' || c == '\u201A' || c == '\u201B') b.Append(c);
      }
      return b.Append('\'').ToString();
    }

    /// <summary>Remove App Files' command: powershell.exe's arguments, hidden, no profile, no prompt. It waits for the
    /// program's process to end (the folder of a running program cannot be removed), gives up if it still runs, then
    /// removes each path (-LiteralPath: no wildcards, a "[" in a user's folder is a "["), retrying for about 10 s while
    /// WebView2's processes and Node end. Each path a single-quoted literal; no double quote anywhere inside, so the
    /// whole script is one quoted argument. Null for no path, an empty one, or one with a double quote or a control
    /// character (no Windows path has them).</summary>
    public static string RemovalCommand(int pid, IList<string> paths)
    {
      if (pid <= 0 || paths == null || paths.Count == 0) return null;
      if (paths.Any(p => string.IsNullOrEmpty(p) || p.IndexOf('"') >= 0 || Regex.IsMatch(p, "[\\x00-\\x1f]"))) return null;
      var id = pid.ToString(CultureInfo.InvariantCulture);
      var script = "$ErrorActionPreference = 'SilentlyContinue'; "
        + "Wait-Process -Id " + id + " -Timeout 120 -ErrorAction SilentlyContinue; "
        + "if (Get-Process -Id " + id + " -ErrorAction SilentlyContinue) { exit 2 }; "
        + "$targets = @(" + string.Join(", ", paths.Select(PsLiteral)) + "); "
        + "for ($i = 0; $i -lt 20; $i++) { "
        + "$left = @($targets | Where-Object { Test-Path -LiteralPath $_ }); "
        + "if ($left.Count -eq 0) { exit 0 }; "
        + "foreach ($t in $left) { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue }; "
        + "Start-Sleep -Milliseconds 500 }; "
        + "exit 1";
      return "-NoProfile -NonInteractive -WindowStyle Hidden -Command \"" + script + "\"";
    }
  }
}
