// The Windows app's decisions, run on Linux by the builder before it compiles the app (kit: portable/windows, F-170):
// the same cases as the Mac app's self-test where they need no window (F-160). A plain program, no test framework:
// it prints each case and exits 1 if any fails.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using MiaDesktop;

static class PolicyTests
{
  static int failed;
  static int passed;

  static void Check(string name, bool ok, object detail = null)
  {
    if (ok) passed++; else failed++;
    Console.WriteLine((ok ? "ok   " : "FAIL ") + name + (ok || detail == null ? "" : " (" + detail + ")"));
  }

  static Uri U(string s) => new Uri(s);

  static bool IsSingleQuote(char c) => c == '\'' || c == '‘' || c == '’' || c == '‚' || c == '‛';

  /// <summary>The single-quoted literals of a PowerShell command, read as PowerShell's tokenizer reads them: any of the
  /// five single-quote characters opens and closes one, two in a row inside it are one</summary>
  static List<string> ReadLiterals(string command)
  {
    var found = new List<string>();
    for (var i = 0; i < command.Length; i++)
    {
      if (!IsSingleQuote(command[i])) continue;
      var b = new System.Text.StringBuilder();
      for (i++; i < command.Length; i++)
      {
        if (IsSingleQuote(command[i]))
        {
          if (i + 1 < command.Length && IsSingleQuote(command[i + 1])) { b.Append(command[i + 1]); i++; continue; }
          break;
        }
        b.Append(command[i]);
      }
      found.Add(b.ToString());
    }
    return found;
  }

  static int Main()
  {
    var app = U("http://127.0.0.1:3150/");
    NavState Fresh(string committed)
    {
      var s = new NavState { App = app };
      s.Starting(1, U(committed), false, false);
      s.Commit(1, null);
      return s;
    }

    // The origin
    Check("same origin: scheme, host and port", Policy.SameOrigin(U("http://127.0.0.1:3150/x?y#z"), app));
    Check("another port is another origin", !Policy.SameOrigin(U("http://127.0.0.1:3000/"), app));
    Check("localhost is not 127.0.0.1", !Policy.SameOrigin(U("http://localhost:3150/"), app));
    Check("origin text as location.origin writes it", Policy.OriginText(app) == "http://127.0.0.1:3150" && Policy.OriginText(U("https://studio.strategy.com/x")) == "https://studio.strategy.com");
    Check("blob: URL's origin", Policy.SameOrigin(Policy.BlobOrigin(U("blob:http://127.0.0.1:3150/6b1d3c")), app));

    // Links from the app's page
    var s1 = Fresh("http://127.0.0.1:3150/#/list");
    Check("on the app's page after its first load", s1.OnApp && s1.AppLoad == null);
    Check("a link to another site opens in the browser", s1.Starting(2, U("https://example.com/"), false, true) == NavAction.OpenOutside);
    Check("the app's own link stays", s1.Starting(3, U("http://127.0.0.1:3150/#/people"), false, true) == NavAction.Allow);
    Check("a script's load of another site stays (not a click)", Fresh("http://127.0.0.1:3150/").Starting(4, U("https://example.com/"), false, false) == NavAction.Allow);

    // The sign-in: /auth/login redirected twice to other origins stays in the window
    var s2 = Fresh("http://127.0.0.1:3150/");
    Check("the sign-in's link to the app's address stays", s2.Starting(10, U("http://127.0.0.1:3150/auth/login"), false, true) == NavAction.Allow);
    Check("its redirect to Strategy stays", s2.Starting(10, U("https://studio.strategy.com/collaboration/authorize?x=1"), true, false) == NavAction.Allow);
    Check("its redirect to the company's sign-in stays", s2.Starting(10, U("https://login.microsoftonline.com/common/oauth2"), true, false) == NavAction.Allow);
    var committed = s2.Commit(10, null);
    Check("the committed page is the last redirect's, not the first address", committed.Host == "login.microsoftonline.com" && !s2.OnApp, committed);
    Check("the app's load ends at its commit", s2.AppLoad == null);
    Check("on the sign-in's page its own links and forms stay", s2.Starting(11, U("https://login.microsoftonline.com/next"), false, true) == NavAction.Allow);
    s2.Commit(11, null);
    Check("the callback back to the app stays", s2.Starting(12, U("http://127.0.0.1:3150/?code=x&state=y"), true, false) == NavAction.Allow);
    s2.Commit(12, null);
    Check("back on the app after the round trip", s2.OnApp);
    Check("after the round trip other sites still open in the browser", s2.Starting(13, U("https://example.com/"), false, true) == NavAction.OpenOutside);

    // A redirect that is not the app's own load: a link from the app's page to another site, then its redirects
    var s3 = Fresh("http://127.0.0.1:3150/");
    Check("a redirect of another load keeps going where it was allowed", s3.Starting(20, U("https://a.example/"), true, false) == NavAction.Allow);
    // A load replaced by another: the failure of the replaced one never clears the newer app load
    var s4 = Fresh("http://127.0.0.1:3150/");
    s4.Starting(30, U("http://127.0.0.1:3150/auth/login"), false, true);
    s4.Starting(31, U("http://127.0.0.1:3150/auth/login"), false, true);
    s4.Ended(30);
    Check("the failure of a replaced load leaves the newer one", s4.AppLoad == 31UL);
    Check("the newer one's redirect stays", s4.Starting(31, U("https://studio.strategy.com/"), true, false) == NavAction.Allow);

    // Back from another site to the app's page (a history navigation, maybe from the back-forward cache)
    var s5 = Fresh("https://studio.strategy.com/");
    s5.Starting(40, U("http://127.0.0.1:3150/#/list"), false, false);
    s5.Commit(40, null);
    Check("Back from another site: the app knows its page again", s5.OnApp);
    Check("a commit with no NavigationStarting takes the fallback", new NavState { App = app }.Commit(99, app) == app);

    // A load the app itself starts (Home, a retry) is no click, even to another site
    var s7 = Fresh("http://127.0.0.1:3150/");
    s7.HostNext = true;
    Check("the app's own load of another site stays in the window", s7.Starting(60, U("https://studio.strategy.com/x"), false, true) == NavAction.Allow && !s7.HostNext);
    Check("and the next click is a click again", Fresh("http://127.0.0.1:3150/").Starting(61, U("https://example.com/"), false, true) == NavAction.OpenOutside);

    // Other schemes
    var s6 = Fresh("http://127.0.0.1:3150/");
    Check("mailto from a click on the app's page opens the mail app", s6.Starting(50, U("mailto:someone@example.com"), false, true) == NavAction.OpenOutside);
    Check("mailto from a script never", s6.Starting(51, U("mailto:someone@example.com"), false, false) == NavAction.Cancel);
    Check("mailto from another site never", Fresh("https://studio.strategy.com/").Starting(52, U("mailto:a@b.c"), false, true) == NavAction.Cancel);
    Check("any other scheme never", s6.Starting(53, U("ms-settings:privacy"), false, true) == NavAction.Cancel && s6.Starting(54, U("file:///C:/Windows/"), false, true) == NavAction.Cancel);
    Check("only http, https, mailto and tel leave the app", Policy.MayOpenOutside(U("https://x.example/")) && Policy.MayOpenOutside(U("tel:+391")) && !Policy.MayOpenOutside(U("file:///C:/")) && !Policy.MayOpenOutside(U("javascript:alert(1)")));

    // New windows
    Check("target=_blank to another site from the app: the browser", Policy.NewWindow(Fresh("http://127.0.0.1:3150/"), U("https://example.com/")) == NavAction.OpenOutside);
    Check("target=_blank to the app's page: in the window", Policy.NewWindow(Fresh("http://127.0.0.1:3150/"), U("http://127.0.0.1:3150/#/x")) == NavAction.Allow);
    Check("a sign-in page's pop-up: in the window", Policy.NewWindow(Fresh("https://login.microsoftonline.com/"), U("https://login.microsoftonline.com/popup")) == NavAction.Allow);

    // Downloads
    Check("an export from the app's page", Policy.MayDownload(Fresh("http://127.0.0.1:3150/"), U("blob:http://127.0.0.1:3150/abc")));
    Check("never from another site", !Policy.MayDownload(Fresh("https://example.com/"), U("blob:https://example.com/abc")) && !Policy.MayDownload(Fresh("http://127.0.0.1:3150/"), U("https://example.com/file.exe")));
    var dir = Path.Combine(Path.GetTempPath(), "dl");
    var taken = new HashSet<string> { Path.Combine(dir, "export.csv") };
    Check("a taken name becomes \"name 2\"", Policy.DownloadPath(dir, "export.csv", taken.Contains) == Path.Combine(dir, "export 2.csv"));
    Check("a name with a folder part, dots and reserved characters", Path.GetFileName(Policy.DownloadPath(dir, "..\\..\\.hidden:a?.csv", _ => false)) == "hidden-a-.csv", Policy.DownloadPath(dir, "..\\..\\.hidden:a?.csv", _ => false));
    Check("Windows' reserved names", Path.GetFileName(Policy.DownloadPath(dir, "con.csv", _ => false)) == "_con.csv" && Path.GetFileName(Policy.DownloadPath(dir, "", _ => false)) == "download");

    // Settings
    Check("PORT as dotenv reads it", Policy.PortIn("# PORT=1\nexport PORT = \"3150\" # mine\r\n") == 3150 && Policy.PortIn("PORT='3151'") == 3151 && Policy.PortIn("# PORT=3000") == null && Policy.PortIn("PORT=99999") == null);
    Check("the last PORT line wins", Policy.PortIn("PORT=3000\nPORT=3150\n") == 3150);
    Check("the port the server logged, the last one", Policy.LoggedPort("x: http://127.0.0.1:3000\r\nApp: http://127.0.0.1:3152\n") == 3152 && Policy.LoggedPort("nothing") == null);

    // Zoom, insets, texts
    Check("zoom floor 80%, ceiling 300%, in tenths", Policy.ClampZoom(0.5) == 0.8 && Policy.ClampZoom(3.4) == 3 && Policy.ClampZoom(1.04) == 1 && Policy.ClampZoom(double.NaN) == 1);
    Check("caption buttons' room grows as the zoom shrinks", Policy.InsetRight(184, 1) == 184 && Policy.InsetRight(184, 0.8) == 230 && Policy.InsetRight(184, 2) == 92);
    Check("JavaScript literals", Policy.Js("a\"b\\</script>\u2028") == "\"a\\\"b\\\\\\u003c/script>\\u2028\"" && Policy.Js(new Dictionary<string, object> { { "active", true }, { "n", 2 } }) == "{\"active\":true,\"n\":2}" && Policy.Js(null) == "null");
    Check("insets as setWindow takes them", Policy.Js(new Dictionary<string, object> { { "insets", new Dictionary<string, object> { { "left", 0 }, { "right", 230 } } } }) == "{\"insets\":{\"left\":0,\"right\":230}}");
    Check("a dialog names the host only, never the address", Policy.HostOf(U("https://login.microsoftonline.com/x?code=secret")) == "login.microsoftonline.com");
    Check("notification text is generic", Policy.AnswerBody(0) == "Your answer is ready." && Policy.AnswerBody(1).EndsWith("One draft waits for your approval.") && Policy.AnswerBody(3).Contains("3 drafts"));
    Check("badge text", Policy.BadgeText(0) == null && Policy.BadgeText(4) == "4" && Policy.BadgeText(12) == "9+");
    Check("routes of the shell only", Policy.IsRoute("#/list") && Policy.IsRoute("#/record/Name%20X") && !Policy.IsRoute("javascript:alert(1)") && !Policy.IsRoute("#/x\"y"));

    // The shell's navigation: its layout and whether it has approvals decide the menus (a shell that sends neither
    // field keeps them all)
    Dictionary<string, object> Nav(string key, object value) => new Dictionary<string, object> { { "modules", Array.Empty<object>() }, { key, value } };
    Check("no sidebar under the top menu", !Policy.HasSidebar(Nav("layout", "top")));
    Check("a sidebar when the shell says side, says nothing, or sends no navigation", Policy.HasSidebar(Nav("layout", "side")) && Policy.HasSidebar(new Dictionary<string, object>()) && Policy.HasSidebar(null));
    Check("a layout of another type or spelling keeps the sidebar", Policy.HasSidebar(Nav("layout", 1)) && Policy.HasSidebar(Nav("layout", null)) && Policy.HasSidebar(Nav("layout", "TOP")) && Policy.HasSidebar(Nav("layout", true)));
    Check("no approvals when the shell says none, as before when it says nothing", !Policy.HasApprovals(Nav("approvals", false)) && Policy.HasApprovals(Nav("approvals", true)) && Policy.HasApprovals(new Dictionary<string, object>()) && Policy.HasApprovals(null));
    Check("approvals of another type keep the drafts' menus", Policy.HasApprovals(Nav("approvals", "false")) && Policy.HasApprovals(Nav("approvals", 0)) && Policy.HasApprovals(Nav("approvals", null)));

    // A sign-in on another Strategy host (an environment chosen in the app, not the one in the settings): no list of
    // hosts, the load the app's own address started keeps its redirects wherever they go
    var s8 = Fresh("http://127.0.0.1:3150/");
    var signIn = s8.Starting(80, U("http://127.0.0.1:3150/auth/login"), false, true) == NavAction.Allow && s8.AppLoad == 80UL
      && s8.Starting(80, U("https://other.example.test/collaboration/authorize?x=1"), true, false) == NavAction.Allow && s8.AppLoad == 80UL
      && s8.Starting(80, U("https://login.company.example.test/saml"), true, false) == NavAction.Allow && s8.AppLoad == 80UL;
    var atCompany = s8.Commit(80, null);
    signIn = signIn && atCompany.Host == "login.company.example.test" && !s8.OnApp && s8.AppLoad == null
      && s8.Starting(81, U("https://other.example.test/collaboration/sso"), false, true) == NavAction.Allow;
    s8.Commit(81, null);
    signIn = signIn && s8.Starting(82, U("http://127.0.0.1:3150/?code=x&state=y"), true, false) == NavAction.Allow;
    s8.Commit(82, null);
    Check("a sign-in on another Strategy host stays in the window", signIn && s8.OnApp);
    Check("a link from the app's page to that host still opens in the browser", s8.Starting(83, U("https://other.example.test/"), false, true) == NavAction.OpenOutside);
    var s9 = Fresh("https://other.example.test/collaboration/authorize?x=1");
    Check("on that host's page its own forms stay", s9.Starting(90, U("https://other.example.test/collaboration/login"), false, true) == NavAction.Allow && Policy.NewWindow(s9, U("https://other.example.test/popup")) == NavAction.Allow);

    // Start with Windows across builds: an existing Run value follows the running program; none is ever created
    var exe = @"C:\Users\Ann\AppData\Local\App X\app\2026-12-01-abc1234-0a1b2c\App X.exe";
    Check("Start with Windows' value is the program's path, quoted", Policy.RunValue(exe) == "\"" + exe + "\"");
    Check("Start with Windows is re-pointed to the running build",
      Policy.RepointRunValue("\"C:\\Users\\Ann\\AppData\\Local\\App X\\app\\2026-11-30-def5678-ffeedd\\App X.exe\"", exe) == "\"" + exe + "\""
      && Policy.RepointRunValue("\"C:\\Users\\Ann\\AppData\\Local\\Programs\\App X\\App X.exe\"", exe) == "\"" + exe + "\""
      && Policy.RepointRunValue("", exe) == "\"" + exe + "\"");
    Check("Start with Windows left alone when off, or already this build in any letter case",
      Policy.RepointRunValue(null, exe) == null && Policy.RepointRunValue("\"" + exe.ToUpperInvariant() + "\"", exe) == null && Policy.RepointRunValue(" \"" + exe + "\" ", exe) == null);

    // Remove App Files: the app's own folders only, none for an installed copy
    const string Local = @"C:\Users\Ann\AppData\Local", Roaming = @"C:\Users\Ann\AppData\Roaming";
    const string Build = Local + @"\App X\app\2026-12-01-abc1234-0a1b2c";
    string[] Targets(string dir, bool also, string name = "App X", string local = Local, string roaming = Roaming) => Policy.RemovalTargets(dir, local, roaming, name, also);
    bool Same(string[] got, params string[] want) => got.Length == want.Length && got.Zip(want, (a, b) => a == b).All(x => x);
    var removeOk =
      Same(Targets(Build, false), Local + @"\App X\app")
      && Same(Targets(Build, true), Local + @"\App X\app", Roaming + @"\App X", Local + @"\App X\WebView2")
      // an installed copy (the installer's folder, or the program anywhere else) gets none
      && Targets(Local + @"\Programs\App X", true).Length == 0
      && Targets(@"D:\Tools\App X", true).Length == 0
      // only a build's folder directly under app\: not app\ itself, not deeper
      && Targets(Local + @"\App X\app", true).Length == 0
      && Targets(Build + @"\sub", true).Length == 0
      && Targets(Local + @"\App X", true).Length == 0
      // a variant is another app: its own folders, and never the other's
      && Same(Targets(Local + @"\App X Beta\app\k1", true, "App X Beta"), Local + @"\App X Beta\app", Roaming + @"\App X Beta", Local + @"\App X Beta\WebView2")
      && Targets(Local + @"\App X Beta\app\k1", true).Length == 0
      && Targets(Build, true, "App X Beta").Length == 0;
    Check("Remove App Files removes only the app's own folders, none for an installed copy", removeOk);
    Check("the same folder in other letter case, slashes or a trailing backslash is still inside, written as the profile's",
      Same(Targets(@"c:\users\ann\appdata\local\APP X\App\2026-12-01-abc1234-0a1b2c\", false), Local + @"\App X\app")
      && Same(Targets(Build.Replace('\\', '/'), true, "App X", Local + @"\", Roaming + @"\"), Local + @"\App X\app", Roaming + @"\App X", Local + @"\App X\WebView2"));
    Check("an apostrophe or a bracket in a user's folder is a plain name",
      Same(Targets(@"C:\Users\O'Brien [it]\AppData\Local\App X\app\k1", true, "App X", @"C:\Users\O'Brien [it]\AppData\Local", @"C:\Users\O'Brien [it]\AppData\Roaming"),
        @"C:\Users\O'Brien [it]\AppData\Local\App X\app", @"C:\Users\O'Brien [it]\AppData\Roaming\App X", @"C:\Users\O'Brien [it]\AppData\Local\App X\WebView2"));
    Check("a share's profile is a root, a relative or empty one is not",
      Same(Targets(@"\\srv\home\ann\Local\App X\app\k1", false, "App X", @"\\srv\home\ann\Local", @"\\srv\home\ann\Roaming"), @"\\srv\home\ann\Local\App X\app")
      && Targets(@"App X\app\k1", true, "App X", "", Roaming).Length == 0
      && Targets(@"\App X\app\k1", true, "App X", @"\", Roaming).Length == 0
      && Targets(@"\\srv\App X\app\k1", true, "App X", @"\\srv", Roaming).Length == 0
      && Targets(Build, true, "App X", Local, null).Length == 0);
    Check("\"..\" is refused anywhere, and the key is never . or ..",
      Targets(Local + @"\App X\app\..\..\..", true).Length == 0
      && Targets(Local + @"\App X\app\k1\..", true).Length == 0
      && Targets(Local + @"\App X\app\.", true).Length == 0
      && Targets(Build, true, "App X", @"C:\Users\Ann\AppData\Local\..\Local").Length == 0
      && Targets(Build, true, "..").Length == 0);
    Check("a name that is not a plain folder name gets none",
      new[] { "", " App X", "App X.", ".", @"App X\app", "App/X", "App:X", null }.All(n => Policy.RemovalTargets(Build, Local, Roaming, n, true).Length == 0));
    Check("never a folder that holds the profile's own folders",
      Targets(@"C:\P\App X\L\App X\app\k1", true, "App X", @"C:\P\App X\L", @"C:\P").Length == 0
      && Same(Targets(@"C:\P\App X\L\App X\app\k1", false, "App X", @"C:\P\App X\L", @"C:\P"), @"C:\P\App X\L\App X\app"));

    // Remove App Files' command: PowerShell, every path a single-quoted literal
    var paths = new[] { Local + @"\App X\app", @"C:\Users\O'Brien [it]\AppData\Roaming\App X", "C:\\Users\\O\u2019Neil\\AppData\\Local\\App X\\WebView2" };
    var command = Policy.RemovalCommand(4321, paths);
    var quoting = command != null
      && command.StartsWith("-NoProfile -NonInteractive -WindowStyle Hidden -Command \"", StringComparison.Ordinal) && command.EndsWith("\"", StringComparison.Ordinal)
      && command.Count(c => c == '"') == 2
      && command.Contains("'C:\\Users\\O''Brien [it]\\AppData\\Roaming\\App X'")
      && command.Contains("'C:\\Users\\O\u2019\u2019Neil\\AppData\\Local\\App X\\WebView2'")
      && ReadLiterals(command).SequenceEqual(paths.Prepend("SilentlyContinue"));
    Check("the removal's command quotes every path", quoting, command);
    Check("the removal waits for the program, gives up while it runs, removes by literal path and retries",
      command != null && command.Contains("Wait-Process -Id 4321 ") && command.Contains("if (Get-Process -Id 4321 -ErrorAction SilentlyContinue) { exit 2 }")
      && command.Contains("Remove-Item -LiteralPath $t -Recurse -Force") && command.Contains("Test-Path -LiteralPath $_") && !command.Contains(" -Path ")
      && command.Contains("for ($i = 0; $i -lt 20; $i++)") && command.Contains("Start-Sleep -Milliseconds 500")
      && command.IndexOf("Wait-Process", StringComparison.Ordinal) < command.IndexOf("Remove-Item", StringComparison.Ordinal));
    Check("no removal without a path, or with a double quote or a control character in one",
      Policy.RemovalCommand(4321, new string[0]) == null && Policy.RemovalCommand(4321, null) == null && Policy.RemovalCommand(0, paths) == null
      && Policy.RemovalCommand(4321, new[] { "C:\\a\"b" }) == null && Policy.RemovalCommand(4321, new[] { "C:\\a\nb" }) == null && Policy.RemovalCommand(4321, new[] { "" }) == null);

    Console.WriteLine((failed == 0 ? "OK" : "FAILED") + " passed " + passed + " failed " + failed);
    return failed == 0 ? 0 : 1;
  }
}
