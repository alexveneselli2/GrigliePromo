// The Windows app (kit: portable/windows, F-170): a WinForms window with WebView2 that shows the MIA app in a window of
// its own instead of the browser, the Mac app's counterpart (portable/mac, F-159, F-160; the desktop-app skill's parity
// table). scripts/portable.ts compiles portable/windows/*.cs for .NET Framework 4.8 into "<name>.exe", which the NSIS
// installer puts beside desktop\ (bridge.js, windows.css) and app\ (the package). What it does:
// - starts the package's server with Node in a Job Object (Server.cs) and shows it; Quit, or the app's end however it
//   ends, stops it;
// - on the app shell, merges the title bar into the page's top bar, with its own caption buttons (Chrome.cs,
//   desktop/windows.css), and talks to the page through desktop/bridge.js;
// - the taskbar badge, the notification-area icon and its menu, a notification when MIA Assistant answers while the
//   person is elsewhere (Tray.cs), Ask MIA from anywhere (QuickAsk.cs), the Settings window (SettingsForm.cs), the
//   app's menu with Go built from the shell's own pages;
// - keeps the sign-in (Strategy, the company's SSO) in the window, opens other sites in the browser, saves exports to
//   Downloads, shows the pages' dialogs as the app's own (Policy.cs decides, Dialogs.cs shows);
// - closing the window hides it: the server and the signed-in session stay, the notification-area icon shows it again.
// It never reads the session cookie, never calls the app's API itself, and has no control that approves or sends
// anything: those stay the page's (rule 5). It never logs an address: a sign-in's carries a code (rule 3).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MiaDesktop
{
  sealed class MainForm : Form
  {
    readonly Server server = new Server();
    readonly NavState nav = new NavState();
    readonly HotKeys hotKeys = new HotKeys();
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly WebView2 web = new WebView2();
    readonly Panel loading = new Panel();
    readonly Label status = new Label();
    readonly CaptionBar captions = new CaptionBar();
    readonly ContextMenuStrip appMenu = new ContextMenuStrip();
    readonly ContextMenuStrip trayMenu = new ContextMenuStrip();
    readonly ToolTip tips = new ToolTip();
    readonly Tray tray;
    readonly QuickAskForm quickAsk;
    readonly int taskbarCreated = Native.RegisterWindowMessage("TaskbarButtonCreated");
    readonly HashSet<string> downloads = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    readonly List<DateTime> pageCrashes = new List<DateTime>();
    SettingsForm settings;
    Panel missing;
    CoreWebView2 core;
    string scriptId;
    Uri appUrl;
    string pageKind = "";
    int pending;
    double topbar;
    bool merged, fullscreen, quitting, revealed, firstServerStart = true;
    int selfTestRestarts;
    Rectangle beforeFullscreen;
    FormWindowState stateBeforeFullscreen, lastShownState = FormWindowState.Normal;
    DateTime lastDrag, lastToggle;
    Point lastDragAt;
    Dictionary<string, object> navInfo = new Dictionary<string, object>();
    string appliedShortcut;
    bool? appliedRestore, appliedStandard;
    /// <summary>A self-test's record of what would have opened outside the app, and of what happened</summary>
    public readonly List<string> ExternalOpens = new List<string>();
    public readonly List<string> Notes = new List<string>();
    const int MenuCommand = 0x0110;

    public MainForm()
    {
      Text = Env.AppName;
      try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { /* the default one */ }
      AutoScaleMode = AutoScaleMode.Dpi;
      StartPosition = FormStartPosition.Manual;
      BackColor = Color.White;
      Font = new Font("Segoe UI", 9f);

      web.Dock = DockStyle.Fill;
      web.DefaultBackgroundColor = Color.White;
      loading.Dock = DockStyle.Fill;
      loading.BackColor = Color.White;
      var side = (int)Math.Round(112 * DeviceDpi / 96.0);
      var picture = new PictureBox { Image = Icon?.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Size = new Size(side, side) };
      status.AutoSize = true;
      status.ForeColor = Color.FromArgb(0x5f, 0x5f, 0x5f);
      status.Font = new Font("Segoe UI", 10f);
      status.Text = "Starting " + Env.AppName + "…";
      var bar = new ProgressBar { Style = ProgressBarStyle.Marquee, Width = 160, Height = 4, MarqueeAnimationSpeed = 30 };
      loading.Controls.AddRange(new Control[] { picture, status, bar });
      loading.Resize += (_, __) =>
      {
        picture.Location = new Point((loading.Width - picture.Width) / 2, loading.Height / 2 - picture.Height - 20);
        status.Location = new Point((loading.Width - status.Width) / 2, picture.Bottom + 14);
        bar.Location = new Point((loading.Width - bar.Width) / 2, status.Bottom + 14);
      };
      status.TextChanged += (_, __) => status.Location = new Point((loading.Width - status.Width) / 2, status.Top);

      captions.Visible = false;
      captions.Anchor = AnchorStyles.Top | AnchorStyles.Right;
      captions.Clicked += CaptionClicked;
      captions.MouseMove += (_, e) => tips.SetToolTip(captions, CaptionBar.Tip(PartAt(e.Location)));

      Controls.Add(captions);
      Controls.Add(loading);
      Controls.Add(web);
      captions.BringToFront();

      appMenu.Opening += (_, __) => FillAppMenu(appMenu.Items);
      trayMenu.Opening += (_, __) => FillTrayMenu(trayMenu.Items);
      tray = new Tray(this, Icon, trayMenu);
      tray.Open += () => ShowWindow(null);
      quickAsk = new QuickAskForm(Icon);
      quickAsk.Submitted += Ask;
      server.UnexpectedExit += tail => BeginInvokeSafe(() => ServerStopped(tail));
      Prefs.Changed += () => BeginInvokeSafe(ApplyPreferences);
      web.ZoomFactorChanged += (_, __) => ZoomChanged();
      web.KeyDown += WebKeyDown;
      // The held key is forgotten when it comes up, and whenever the page loses the keyboard (Print, Settings and Help
      // take it before the key comes up), so the same shortcut works the next time
      web.KeyUp += (_, __) => keyHeld = Keys.None;
      web.LostFocus += (_, __) => keyHeld = Keys.None;
      DpiChanged += (_, __) => LayoutCaptions();
      RestorePlace();
    }

    CaptionBar.Part PartAt(Point p) => captions.Width == 0 ? CaptionBar.Part.None : (CaptionBar.Part)Math.Min(CaptionBar.Count - 1, p.X * CaptionBar.Count / captions.Width);

    void BeginInvokeSafe(Action a)
    {
      if (IsDisposed || !IsHandleCreated) return;
      try { BeginInvoke(a); } catch (InvalidOperationException) { /* closing */ }
    }

    // MARK: launch and quit

    protected override void OnHandleCreated(EventArgs e)
    {
      base.OnHandleCreated(e);
      // The app's menu is also in the window's system menu (Alt+Space, a right-click on the title bar), so it is there
      // with Windows' own title bar too
      try
      {
        var sys = Native.GetSystemMenu(Handle, false);
        Native.AppendMenu(sys, Native.MF_SEPARATOR, IntPtr.Zero, null);
        Native.AppendMenu(sys, Native.MF_STRING, (IntPtr)MenuCommand, Env.AppName + " Menu…");
      }
      catch { /* no system menu entry */ }
    }

    protected override void OnLoad(EventArgs e)
    {
      base.OnLoad(e);
      var scale = DeviceDpi / 96.0;
      MinimumSize = new Size((int)(900 * scale), (int)(600 * scale));
      ApplyPreferences();
      if (Prefs.Bool(Prefs.WindowMaximized)) WindowState = FormWindowState.Maximized;
      lastShownState = WindowState;
      _ = InitAsync();
    }

    async Task InitAsync()
    {
      try
      {
        CoreWebView2Environment.GetAvailableBrowserVersionString();
      }
      catch (Exception e) when (!(e is WebView2RuntimeNotFoundException))
      {
        // The loader missing or for another processor, or anything else: the app in the browser, said once
        Env.Log("webview2: not usable: " + e.GetType().Name + ": " + e.Message);
        ShowMissing(Env.AppName + "'s window could not start its web view (" + e.Message + "). You can open the app in your browser meanwhile.", false);
        StartServer();
        return;
      }
      catch (WebView2RuntimeNotFoundException)
      {
        Env.Log("webview2: runtime not found");
        ShowMissing("Microsoft Edge WebView2 Runtime is not installed on this PC. " + Env.AppName + " shows its window with it. Install it from Microsoft (it needs no administrator rights for you alone), then open " + Env.AppName + " again; or open the app in your browser meanwhile.", true);
        StartServer();
        return;
      }
      try
      {
        Directory.CreateDirectory(Env.WebDataDir);
        // The company's single sign-on with the Windows account, as Edge does: Conditional Access may ask for it
        var options = new CoreWebView2EnvironmentOptions { AllowSingleSignOnUsingOSPrimaryAccount = true };
        var environment = await CoreWebView2Environment.CreateAsync(null, Env.WebDataDir, options);
        await web.EnsureCoreWebView2Async(environment);
        core = web.CoreWebView2;
        Configure();
        Env.Log("webview2: " + environment.BrowserVersionString);
      }
      catch (Exception e)
      {
        Env.Log("webview2: did not start: " + e.GetType().Name + ": " + e.Message);
        ShowMissing(Env.AppName + "'s window could not start its web view (" + e.Message + "). You can open the app in your browser meanwhile.", false);
        if (Env.OverrideUrl == null) StartServer();
        return;
      }
      var over = Env.OverrideUrl;
      if (over != null) await ShowApp(over);
      else StartServer();
    }

    void Configure()
    {
      var s = core.Settings;
      s.AreDefaultScriptDialogsEnabled = false;
      // The app's own keys (WebKeyDown), not the browser's (its print preview, its zoom, F5, Ctrl+F…)
      s.AreBrowserAcceleratorKeysEnabled = false;
      s.IsStatusBarEnabled = false;
      s.AreDevToolsEnabled = Environment.GetEnvironmentVariable("MIA_DESKTOP_DEVTOOLS") == "1";
      s.IsZoomControlEnabled = true;
      try { s.IsPasswordAutosaveEnabled = false; } catch { /* an older runtime */ }
      web.ZoomFactor = Policy.ClampZoom(Prefs.Num(Prefs.PageZoom));
      core.NavigationStarting += NavigationStarting;
      core.ContentLoading += ContentLoading;
      core.NavigationCompleted += NavigationCompleted;
      core.SourceChanged += (_, e) => { if (!e.IsNewDocument) nav.SameDocument(TryUri(core.Source)); };
      core.DocumentTitleChanged += (_, __) => UpdateTitle();
      core.NewWindowRequested += NewWindowRequested;
      core.WebMessageReceived += WebMessageReceived;
      core.ScriptDialogOpening += ScriptDialogOpening;
      core.DownloadStarting += DownloadStarting;
      core.ProcessFailed += ProcessFailed;
      // Other schemes are decided in NavigationStarting; anything that still reaches here goes nowhere
      try { core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true; } catch { /* an older runtime */ }
    }

    void StartServer()
    {
      status.Text = "Starting " + Env.AppName + "…";
      var first = firstServerStart;
      firstServerStart = false;
      Task.Run(() => server.Start(first)).ContinueWith(t =>
      {
        if (t.IsFaulted) Env.Log("server: start failed: " + t.Exception?.GetBaseException().GetType().Name);
        BeginInvokeSafe(() => ServerStarted(t.IsFaulted ? Server.Outcome.Failed : t.Result));
      });
    }

    async void ServerStarted(Server.Outcome outcome)
    {
      switch (outcome)
      {
        case Server.Outcome.Started:
          // It may have ended between its answer and now: then it is a stopped server, not a started one
          if (!server.Alive) { ServerStopped(Server.LogTail()); return; }
          server.Running = true;
          await ShowApp(server.Url);
          break;
        case Server.Outcome.AlreadyAnswering:
          if (Env.IsSelfTest) { Notes.Add("server: something already answered on port " + server.Port + "; shown, not owned"); await ShowApp(server.Url); return; }
          var r = Dialog.Ask(this, Env.AppName, "Something already answers on port " + server.Port, "It may be another copy of " + Env.AppName + " that is still running, or another program on that port. " + Env.AppName + " can show it, but Quit will not stop it. To run its own server, end the other one, or set another PORT in Settings, Edit Server Settings.", new[] { "Show It", "Quit" });
          if (r.choice == 0) await ShowApp(server.Url); else Quit();
          break;
        default:
          if (Env.IsSelfTest) { Notes.Add("server: did not start"); Quit(); return; }
          var f = Dialog.Ask(this, Env.AppName, Env.AppName + " did not start", server.FailedWhy, new[] { "Quit", "Show Log" });
          if (f.choice == 1) SettingsForm.OpenInNotepad(Env.LogFile);
          Quit();
          break;
      }
    }

    /// <summary>The server the app started ended by itself</summary>
    void ServerStopped(string tail)
    {
      if (quitting) return;
      if (Env.IsSelfTest)
      {
        selfTestRestarts++;
        Notes.Add("server: stopped by itself; restart " + selfTestRestarts);
        if (selfTestRestarts <= 3) StartServer(); else Quit();
        return;
      }
      ShowWindow(null);
      var r = Dialog.Ask(this, Env.AppName, Env.AppName + "'s server stopped", "The pages cannot load until it starts again. The end of its log:\n\n" + tail, new[] { "Restart", "Show Log", "Quit" });
      if (r.choice == 0) StartServer();
      else if (r.choice == 1) SettingsForm.OpenInNotepad(Env.LogFile);
      else if (r.choice == 2) Quit();
    }

    /// <summary>Loads the app's address, with the bridge for that origin injected first</summary>
    async Task ShowApp(Uri url)
    {
      appUrl = url;
      nav.App = url;
      if (missing != null) { UpdateMissing(); return; }
      if (core == null) return;
      await InstallBridge();
      status.Text = "Opening " + Env.AppName + "…";
      nav.HostNext = true;
      core.Navigate(url.AbsoluteUri);
    }

    async Task InstallBridge()
    {
      if (core == null || appUrl == null) return;
      if (scriptId != null) core.RemoveScriptToExecuteOnDocumentCreated(scriptId);
      scriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(BridgeSource());
    }

    /// <summary>bridge.js called with this host's config, for the app's origin</summary>
    string BridgeSource()
    {
      var bridge = (Env.DesktopFile("bridge.js") ?? "").Trim();
      if (bridge.Length == 0) { Env.Log("bridge: desktop\\bridge.js is missing"); return "void 0;"; }
      var standard = Prefs.Bool(Prefs.StandardTitleBar);
      var config = new Dictionary<string, object>
      {
        { "origin", Policy.OriginText(appUrl) },
        { "platform", "windows" },
        { "css", Env.DesktopFile("windows.css") ?? "" },
        { "insets", new Dictionary<string, object> { { "left", 0 }, { "right", standard ? 0 : Policy.InsetRight(CaptionBar.LogicalWidth, web.ZoomFactor) } } },
        { "titlebar", 32 },
        { "resizeEdge", standard ? 0 : 5 },
        { "restore", Prefs.Bool(Prefs.RestoreLastPage) },
      };
      return bridge + "(" + Policy.Js(config) + ");";
    }

    /// <summary>Quits even with one of the app's dialogs up: each ends as cancelled (a page's dialog gets its answer,
    /// once), the window goes, then the server stops and the app ends (OnFormClosing)</summary>
    public void Quit()
    {
      if (quitting) return;
      quitting = true;
      Env.Log("quit");
      Dialog.EndAll();
      try { quickAsk.Hide(); settings?.Close(); } catch { /* gone */ }
      BeginInvokeSafe(() =>
      {
        Hide();
        Application.Exit();
      });
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
      // Closing the window hides it: the session and the server stay
      if (!quitting && e.CloseReason == CloseReason.UserClosing)
      {
        e.Cancel = true;
        HideToTray();
        return;
      }
      // Quit, a sign-out or shutdown, Task Manager's End task. Windows asks before a sign-out (and the person may still
      // cancel it): the app stops its server only once the window is really closing (OnFormClosed, WM_ENDSESSION)
      quitting = true;
      Dialog.EndAll();
      base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
      CleanUp();
      base.OnFormClosed(e);
    }

    bool cleanedUp;

    /// <summary>The app's end: its place remembered, the shortcut given back, the server stopped, the icon gone; once</summary>
    void CleanUp()
    {
      if (cleanedUp) return;
      cleanedUp = true;
      SavePlace();
      hotKeys.Unregister();
      server.Stop();
      tray.Dispose();
    }

    void HideToTray()
    {
      if (fullscreen) ToggleFullscreen();
      SavePlace();
      Hide();
      if (!Prefs.Bool(Prefs.HideNoticeShown))
      {
        Prefs.Set(Prefs.HideNoticeShown, true, false);
        tray.Notify(Env.AppName + " is still running", "It keeps you signed in. Click its icon in the notification area to show it again, or Quit from that icon's menu.");
      }
    }

    /// <summary>Brings the window forward, on a route of the shell if given</summary>
    public void ShowWindow(string route)
    {
      if (IsDisposed || quitting) return;
      if (!Visible) Show();
      if (WindowState == FormWindowState.Minimized) WindowState = lastShownState;
      if (!Env.IsSelfTest)
      {
        Activate();
        Native.SetForegroundWindow(Handle);
      }
      if (route != null && Policy.IsRoute(route)) Command("go", route);
    }

    /// <summary>The preferences that act at once: the shortcut, the badge, the bridge for the next load, the frame</summary>
    void ApplyPreferences()
    {
      if (!IsHandleCreated) return;
      var id = Prefs.Str(Prefs.QuickAskShortcut);
      if (id != appliedShortcut)
      {
        appliedShortcut = id;
        hotKeys.Apply(Handle, id);
      }
      tray.SetBadge(pending);
      var restore = Prefs.Bool(Prefs.RestoreLastPage);
      var standard = Prefs.Bool(Prefs.StandardTitleBar);
      if (restore != appliedRestore || standard != appliedStandard)
      {
        var frameChanged = appliedStandard.HasValue && standard != appliedStandard;
        appliedRestore = restore;
        appliedStandard = standard;
        _ = InstallBridge();
        if (frameChanged) { UpdateFrame(); PageWindowState(); }
      }
    }

    // MARK: the window's frame

    /// <summary>Merged on the app shell (its top bar is the title bar), Windows' own title bar anywhere else (the welcome
    /// page, the sign-in's pages), or everywhere when the person chose the standard title bar</summary>
    void UpdateFrame()
    {
      var want = !Prefs.Bool(Prefs.StandardTitleBar) && !fullscreen && nav.OnApp && pageKind == "app";
      if (want != merged)
      {
        merged = want;
        if (IsHandleCreated) Native.SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, Native.SWP_FRAMECHANGED | Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
      }
      LayoutCaptions();
    }

    void LayoutCaptions()
    {
      captions.Visible = merged && !fullscreen;
      if (!captions.Visible) return;
      var scale = DeviceDpi / 96.0;
      // topbar is the header's height above its bottom border (bridge.js), rounded down here so that the buttons never
      // cover the border's line, which runs under them as under the rest of the header (the look after M5d)
      var height = Math.Max(32, topbar * web.ZoomFactor);
      var w = (int)Math.Round(CaptionBar.LogicalWidth * scale);
      var h = (int)Math.Floor(height * scale);
      captions.Bounds = new Rectangle(ClientSize.Width - w, 0, w, h);
      captions.Maximized = WindowState == FormWindowState.Maximized;
      captions.BringToFront();
    }

    protected override void OnResize(EventArgs e)
    {
      base.OnResize(e);
      if (WindowState != FormWindowState.Minimized && !fullscreen) lastShownState = WindowState;
      LayoutCaptions();
    }

    protected override void OnActivated(EventArgs e)
    {
      base.OnActivated(e);
      captions.WindowActive = true;
      PageWindowState();
    }

    protected override void OnDeactivate(EventArgs e)
    {
      base.OnDeactivate(e);
      captions.WindowActive = false;
      keyHeld = Keys.None;
      PageWindowState();
    }

    void CaptionClicked(CaptionBar.Part part)
    {
      switch (part)
      {
        case CaptionBar.Part.Menu: appMenu.Show(captions, new Point(0, captions.Height)); break;
        case CaptionBar.Part.Minimize: WindowState = FormWindowState.Minimized; break;
        case CaptionBar.Part.Maximize: ToggleMaximize(); break;
        case CaptionBar.Part.Close: Close(); break;
      }
    }

    void ToggleMaximize()
    {
      lastToggle = DateTime.UtcNow;
      WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    /// <summary>The page asked to move the window (a press on the top bar's empty parts): Windows' own move, with its
    /// snapping, while the press that started it is still down. Two within the double-click time and size are a double
    /// click (the page may not see the second press, which Windows' move took)</summary>
    void StartDrag(bool resizeTop)
    {
      if (!merged || fullscreen) return;
      BeginInvokeSafe(() =>
      {
        // The primary button, wherever the person put it (left-handed: the physical right one)
        if ((Native.GetAsyncKeyState(SystemInformation.MouseButtonsSwapped ? Native.VK_RBUTTON : Native.VK_LBUTTON) & 0x8000) == 0) return;
        var now = DateTime.UtcNow;
        var at = Cursor.Position;
        var size = SystemInformation.DoubleClickSize;
        if (!resizeTop && (now - lastDrag).TotalMilliseconds <= SystemInformation.DoubleClickTime && Math.Abs(at.X - lastDragAt.X) <= size.Width && Math.Abs(at.Y - lastDragAt.Y) <= size.Height)
        {
          lastDrag = DateTime.MinValue;
          ToggleMaximize();
          return;
        }
        lastDrag = now;
        lastDragAt = at;
        // The top edge of a maximized window moves it (and restores it), as Windows' own title bar does
        var hit = resizeTop && WindowState != FormWindowState.Maximized ? Native.HTTOP : Native.HTCAPTION;
        Native.ReleaseCapture();
        Native.SendMessage(Handle, Native.WM_NCLBUTTONDOWN, (IntPtr)hit, IntPtr.Zero);
      });
    }

    void ToggleFullscreen()
    {
      if (!fullscreen)
      {
        beforeFullscreen = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        stateBeforeFullscreen = WindowState;
        fullscreen = true;
        UpdateFrame();
        FormBorderStyle = FormBorderStyle.None;
        WindowState = FormWindowState.Normal;
        Bounds = Screen.FromControl(this).Bounds;
      }
      else
      {
        fullscreen = false;
        FormBorderStyle = FormBorderStyle.Sizable;
        Bounds = beforeFullscreen;
        WindowState = stateBeforeFullscreen;
        UpdateFrame();
      }
      PageWindowState();
    }

    protected override void WndProc(ref Message m)
    {
      // The merged frame: no caption, Windows' own side and bottom borders (to resize, with their shadow); the top of
      // a maximized window, which Windows puts off screen by the frame's thickness, comes back on screen
      if (m.Msg == Native.WM_NCCALCSIZE && m.WParam != IntPtr.Zero && merged && !fullscreen)
      {
        var before = (Native.NCCALCSIZE_PARAMS)Marshal.PtrToStructure(m.LParam, typeof(Native.NCCALCSIZE_PARAMS));
        var top = before.Rgrc0.Top;
        base.WndProc(ref m);
        var after = (Native.NCCALCSIZE_PARAMS)Marshal.PtrToStructure(m.LParam, typeof(Native.NCCALCSIZE_PARAMS));
        after.Rgrc0.Top = top + (Native.IsZoomed(Handle) ? Native.MaximizedTopInset(DeviceDpi) : 0);
        Marshal.StructureToPtr(after, m.LParam, false);
        m.Result = IntPtr.Zero;
        return;
      }
      if (m.Msg == taskbarCreated && taskbarCreated != 0)
      {
        tray.TaskbarButtonCreated();
        tray.SetBadge(pending);
      }
      if (HotKeys.IsOurs(m))
      {
        ToggleQuickAsk();
        return;
      }
      if (m.Msg == Native.WM_SYSCOMMAND && (m.WParam.ToInt64() & 0xFFF0) == MenuCommand)
      {
        appMenu.Show(Cursor.Position);
        return;
      }
      if (m.Msg == Native.WM_QUERYENDSESSION)
      {
        // A sign-out or shutdown: the app's dialogs end first, so nothing holds Windows back
        Env.Log("session ending");
        Dialog.EndAll();
        quitting = true;
      }
      if (m.Msg == Native.WM_ENDSESSION)
      {
        // It ends (the server stops now: no FormClosed may come), or the person cancelled it (the app goes on)
        if (m.WParam != IntPtr.Zero) CleanUp();
        else { quitting = false; Env.Log("session end cancelled"); }
      }
      base.WndProc(ref m);
    }

    void PageWindowState()
    {
      // The app's own pages only (the shell, the welcome page, the identity check), never a sign-in page
      if (core == null || !nav.OnApp || pageKind.Length == 0) return;
      var state = new Dictionary<string, object>
      {
        { "active", Form.ActiveForm == this },
        { "fullscreen", fullscreen },
        { "insets", new Dictionary<string, object> { { "left", 0 }, { "right", merged ? Policy.InsetRight(CaptionBar.LogicalWidth, web.ZoomFactor) : 0 } } },
      };
      _ = core.ExecuteScriptAsync("window.miaDesktop && window.miaDesktop.setWindow(" + Policy.Js(state) + ")");
    }

    void UpdateTitle()
    {
      var t = core?.DocumentTitle ?? "";
      Text = nav.OnApp ? (t.Length == 0 ? Env.AppName : t) : (t.Length == 0 ? "" : t + " — ") + Policy.HostOf(nav.Committed);
    }

    void Reveal()
    {
      if (revealed) return;
      revealed = true;
      loading.Visible = false;
    }

    // MARK: the page

    static Uri TryUri(string s) => Uri.TryCreate(s ?? "", UriKind.Absolute, out var u) ? u : null;

    /// <summary>Runs one of the shell's actions (Shell.command, through the bridge); false when it does not apply. On the
    /// shell's own page only: a page of another site never gets the call</summary>
    public async void Command(string name, object arg = null, Action<bool> done = null)
    {
      if (core == null || !nav.OnApp || pageKind != "app") { done?.Invoke(false); return; }
      try
      {
        var r = await core.ExecuteScriptAsync("window.miaDesktop ? window.miaDesktop.command(" + Policy.Js(name) + ", " + (arg == null ? "undefined" : Policy.Js(arg)) + ") : false");
        done?.Invoke(r == "true");
      }
      catch { done?.Invoke(false); }
    }

    void WebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
      // The app's own documents only (the handler is visible to every page): Strategy's and the company's never reach it
      if (!nav.IsApp(TryUri(e.Source))) return;
      Dictionary<string, object> body;
      try { body = json.DeserializeObject(e.WebMessageAsJson) as Dictionary<string, object>; } catch { return; }
      if (body == null || !(body.TryGetValue("type", out var t) && t is string type)) return;
      switch (type)
      {
        case "page":
          pageKind = body.TryGetValue("kind", out var k) ? k as string ?? "" : "";
          topbar = Number(body, "topbar");
          UpdateFrame();
          PageWindowState();
          break;
        case "drafts":
          pending = (int)Number(body, "pending");
          tray.SetBadge(pending);
          break;
        case "answer":
          Answered(body.TryGetValue("ok", out var ok) && ok is bool b && b);
          break;
        case "navigation":
          navInfo = body.TryGetValue("nav", out var n) && n is Dictionary<string, object> d ? d : new Dictionary<string, object>();
          if (navInfo.ContainsKey("pending")) { pending = (int)Number(navInfo, "pending"); tray.SetBadge(pending); }
          break;
        case "drag":
          StartDrag(body.TryGetValue("edge", out var edge) && edge as string == "top");
          break;
        case "titlebarDoubleClick":
          if (merged && (DateTime.UtcNow - lastToggle).TotalMilliseconds > 600) ToggleMaximize();
          break;
      }
    }

    static double Number(Dictionary<string, object> d, string key)
    {
      if (!d.TryGetValue(key, out var v) || v == null) return 0;
      try { return Convert.ToDouble(v, CultureInfo.InvariantCulture); } catch { return 0; }
    }

    /// <summary>MIA Assistant's turn ended: a notification if the person is elsewhere (generic text, a count at most)</summary>
    void Answered(bool ok)
    {
      if (!ok || !Prefs.Bool(Prefs.NotifyAnswers)) return;
      var watching = Visible && WindowState != FormWindowState.Minimized && Form.ActiveForm == this;
      if (watching) return;
      tray.Notify("MIA Assistant has answered", Policy.AnswerBody(pending));
    }

    // MARK: Ask MIA from anywhere

    void ToggleQuickAsk()
    {
      if (quickAsk.Visible) quickAsk.Hide(); else quickAsk.Present();
    }

    /// <summary>A question from the floating field or the tray's menu, sent through the page's own MIA Assistant</summary>
    void Ask(string text)
    {
      ShowWindow(null);
      if (pageKind != "app" || !nav.OnApp) { Info("Sign in first", "Sign in to " + Env.AppName + " in its window, then ask MIA Assistant again."); return; }
      Command("ask", text, ok => { if (!ok) Info("MIA Assistant is busy", "It is still answering the last question, or it is off on this computer. Your question was: " + text); });
    }

    void Info(string title, string text)
    {
      if (Env.IsSelfTest) { Notes.Add("dialog: " + title); return; }
      BeginInvokeSafe(() => Dialog.Ask(this, Env.AppName, title, text, new[] { "OK" }));
    }

    // MARK: navigation (Policy.cs decides)

    void NavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
    {
      var uri = TryUri(e.Uri);
      // Back, Forward and Reload are no link the person followed, whatever started them (as WebKit's backForward)
      var clicked = e.IsUserInitiated;
      try { if (e.NavigationKind != CoreWebView2NavigationKind.NewDocument) clicked = false; } catch { /* an older runtime */ }
      switch (nav.Starting(e.NavigationId, uri, e.IsRedirected, clicked))
      {
        case NavAction.OpenOutside:
          e.Cancel = true;
          OpenOutside(uri);
          break;
        case NavAction.Cancel:
          e.Cancel = true;
          break;
      }
    }

    void ContentLoading(object sender, CoreWebView2ContentLoadingEventArgs e)
    {
      var committed = nav.Commit(e.NavigationId, TryUri(core.Source));
      // The engine's own error page is no page of the app's, wherever it was going
      if (!nav.IsApp(committed) || e.IsErrorPage) { pageKind = ""; topbar = 0; }
      UpdateFrame();
      UpdateTitle();
    }

    void NavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
    {
      var failedAt = nav.Pending(e.NavigationId);
      nav.Ended(e.NavigationId);
      if (e.IsSuccess) { Reveal(); return; }
      // A server's own answer (a 4xx or 5xx page) is on screen: the page says what went wrong
      var status = 0;
      try { status = e.HttpStatusCode; } catch { /* an older runtime */ }
      if (status != 0) { Reveal(); return; }
      // Cancelled by a decision, or become a download: not failures
      if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled || e.WebErrorStatus == CoreWebView2WebErrorStatus.ConnectionAborted) return;
      Reveal();
      if (Env.IsSelfTest) { Notes.Add("load failed: " + e.WebErrorStatus); return; }
      var why = e.WebErrorStatus;
      // Not inside WebView2's handler: the dialog's loop and the retry come after it
      BeginInvokeSafe(() =>
      {
        var r = Dialog.Ask(this, Env.AppName, Policy.HostOf(failedAt ?? appUrl) + " did not answer", "The page could not load (" + why + ").", new[] { "Try Again", "Cancel" });
        if (r.choice != 0 || core == null) return;
        nav.HostNext = true;
        if (failedAt != null && (failedAt.Scheme == "http" || failedAt.Scheme == "https")) core.Navigate(failedAt.AbsoluteUri); else core.Reload();
      });
    }

    void NewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
      // No second window: the app's own pages and a sign-in page's pop-up open here, other sites in the browser
      e.Handled = true;
      var uri = TryUri(e.Uri);
      switch (Policy.NewWindow(nav, uri))
      {
        case NavAction.Allow:
          nav.HostNext = true;
          core.Navigate(uri.AbsoluteUri);
          break;
        case NavAction.OpenOutside: OpenOutside(uri); break;
      }
    }

    /// <summary>Another site or app: the default browser, or the mail or phone app; nothing else (recorded, not opened,
    /// in a self-test)</summary>
    void OpenOutside(Uri uri)
    {
      if (!Policy.MayOpenOutside(uri)) return;
      if (Env.IsSelfTest) { ExternalOpens.Add(uri.AbsoluteUri); return; }
      try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
      catch (Exception e) { Env.Log("open outside: " + e.GetType().Name); }
    }

    void ProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
    {
      Env.Log("webview2: process failed, " + e.ProcessFailedKind);
      if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
      {
        Info("The window's web view stopped", "Quit " + Env.AppName + " and open it again.");
        return;
      }
      if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited && e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessUnresponsive) return;
      // The page's process ended: reload, three times a minute at most
      var now = DateTime.UtcNow;
      pageCrashes.RemoveAll(t => (now - t).TotalSeconds >= 60);
      pageCrashes.Add(now);
      if (pageCrashes.Count <= 3) core?.Reload();
      else Info("The page keeps stopping", "The web view ended this page several times in a minute. Reload it from the menu, View, Reload Page, or quit and open " + Env.AppName + " again.");
    }

    // MARK: the pages' dialogs

    void ScriptDialogOpening(object sender, CoreWebView2ScriptDialogOpeningEventArgs e)
    {
      var deferral = e.GetDeferral();
      var uri = TryUri(e.Uri);
      var ours = nav.IsApp(uri);
      BeginInvokeSafe(() =>
      {
        try
        {
          if (quitting) return;
          // On another site the dialog says which (a sign-in page's text must never pass for the app's own)
          var heading = ours ? e.Message : Policy.HostOf(uri) + " says:";
          var message = ours ? null : e.Message;
          switch (e.Kind)
          {
            case CoreWebView2ScriptDialogKind.Alert:
              Dialog.Ask(this, Env.AppName, heading, message, new[] { "OK" });
              break;
            case CoreWebView2ScriptDialogKind.Confirm:
              if (Dialog.Ask(this, Env.AppName, heading, message, new[] { "OK", "Cancel" }).choice == 0) e.Accept();
              break;
            case CoreWebView2ScriptDialogKind.Prompt:
              var r = Dialog.Ask(this, Env.AppName, heading, message, new[] { "OK", "Cancel" }, e.DefaultText ?? "");
              if (r.choice == 0) { e.ResultText = r.text ?? ""; e.Accept(); }
              break;
            case CoreWebView2ScriptDialogKind.Beforeunload:
              if (Dialog.Ask(this, Env.AppName, "Leave this page?", "Changes you made may not be saved.", new[] { "Leave", "Stay" }).choice == 0) e.Accept();
              break;
          }
        }
        finally { deferral.Complete(); }
      });
    }

    // MARK: downloads (the pages' exports): into Downloads, under a name not taken yet, with no dialog

    void DownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
    {
      var op = e.DownloadOperation;
      if (!Policy.MayDownload(nav, TryUri(op.Uri))) { e.Cancel = true; return; }
      var dir = Env.IsSelfTest ? Path.Combine(Path.GetTempPath(), "mia-desktop-selftest-downloads") : Native.DownloadsFolder();
      try { Directory.CreateDirectory(dir); } catch { /* the download says */ }
      var path = Policy.DownloadPath(dir, Path.GetFileName(e.ResultFilePath ?? ""), p => File.Exists(p) || downloads.Contains(p));
      downloads.Add(path);
      e.ResultFilePath = path;
      e.Handled = true;
      op.StateChanged += (_, __) =>
      {
        if (op.State == CoreWebView2DownloadState.InProgress) return;
        downloads.Remove(path);
        if (op.State == CoreWebView2DownloadState.Interrupted) Info("The download did not finish", op.InterruptReason.ToString());
        else Env.Log("download: saved");
      };
    }

    // MARK: commands

    void GoHome() { if (core != null && appUrl != null) { nav.HostNext = true; core.Navigate(appUrl.AbsoluteUri); } }
    void GoBack() { if (core != null && core.CanGoBack) core.GoBack(); }
    void GoForward() { if (core != null && core.CanGoForward) core.GoForward(); }
    void ReloadPage() { core?.Reload(); }
    void NewChat() { ShowWindow(null); Command("newChat"); }
    void FocusAssistant() { ShowWindow(null); Command("assistant", true); }

    void SetZoom(double z)
    {
      web.ZoomFactor = Policy.ClampZoom(z);
    }

    /// <summary>Any zoom (the menu's, Ctrl and the wheel, a pinch) stays at 80% at least: below it the brand would slide
    /// under the caption buttons</summary>
    void ZoomChanged()
    {
      var z = web.ZoomFactor;
      var bounded = Math.Min(3, Math.Max(0.8, z));
      if (Math.Abs(bounded - z) > 0.001) { web.ZoomFactor = bounded; return; }
      Prefs.Set(Prefs.PageZoom, z, false);
      LayoutCaptions();
      PageWindowState();
    }

    /// <summary>Print: the page's own print styles (no sidebar on paper), landscape unless the person asks for portrait,
    /// in the web view's print dialog</summary>
    async void PrintPage(bool landscape)
    {
      if (core == null) return;
      if (nav.OnApp && pageKind.Length > 0)
      {
        try { await core.ExecuteScriptAsync("window.miaDesktop && window.miaDesktop.setWindow(" + Policy.Js(new Dictionary<string, object> { { "print", landscape ? "landscape" : "portrait" } }) + ")"); } catch { /* prints as it is */ }
      }
      try { core.ShowPrintUI(CoreWebView2PrintDialogKind.Browser); }
      catch (Exception e)
      {
        Env.Log("print: " + e.GetType().Name);
        if (nav.OnApp) _ = core.ExecuteScriptAsync("window.print()");
      }
    }

    void OpenInBrowser()
    {
      // The app's page on screen (its route included), else the app's address: never another site's
      var current = TryUri(core?.Source);
      var url = nav.OnApp && nav.IsApp(current) ? current : appUrl;
      if (url != null) OpenOutside(url);
    }

    void OpenSettings()
    {
      if (settings == null || settings.IsDisposed)
      {
        var shown = appUrl ?? server.Url;
        settings = new SettingsForm(Policy.OriginText(shown), () => hotKeys.Status, Icon, Policy.HasApprovals(navInfo));
      }
      ShowWindow(null);
      if (!settings.Visible) settings.Show(this);
      settings.Activate();
    }

    void ShowHelp()
    {
      var pkg = Env.PackageDir;
      if (pkg != null) SettingsForm.OpenInNotepad(Path.Combine(pkg, "README.md"));
    }

    void GoPage(int index)
    {
      var pages = CurrentModulePages();
      if (index < pages.Count) Command("go", pages[index].route);
    }

    /// <summary>The app's keys, before the page's: a key the app does not take goes on to the page (Ctrl+K, Ctrl+S,
    /// Ctrl+\, Ctrl+Enter, Alt+1… are the page's own); null when the key is not the app's</summary>
    Action KeyAction(Keys keyData)
    {
      var onApp = nav.OnApp && pageKind == "app";
      switch (keyData)
      {
        case Keys.Control | Keys.N: return onApp ? NewChat : (Action)null;
        case Keys.Control | Keys.Shift | Keys.A: return onApp ? FocusAssistant : (Action)null;
        // Under the top menu there is no sidebar: the key goes on to the page
        case Keys.Control | Keys.Shift | Keys.B: return onApp && Policy.HasSidebar(navInfo) ? () => Command("sidebar") : (Action)null;
        case Keys.Control | Keys.Shift | Keys.M: return onApp ? () => Command("assistant") : (Action)null;
        case Keys.Control | Keys.P: return () => PrintPage(true);
        case Keys.Control | Keys.Shift | Keys.P: return () => PrintPage(false);
        case Keys.Control | Keys.Shift | Keys.O: return OpenInBrowser;
        case Keys.F5:
        case Keys.Control | Keys.R: return ReloadPage;
        case Keys.Control | Keys.Oemplus:
        case Keys.Control | Keys.Shift | Keys.Oemplus:
        case Keys.Control | Keys.Add: return () => SetZoom(web.ZoomFactor + 0.1);
        case Keys.Control | Keys.OemMinus:
        case Keys.Control | Keys.Subtract: return () => SetZoom(web.ZoomFactor - 0.1);
        case Keys.Control | Keys.D0:
        case Keys.Control | Keys.NumPad0: return () => SetZoom(1);
        case Keys.F11: return ToggleFullscreen;
        case Keys.Alt | Keys.Left: return GoBack;
        case Keys.Alt | Keys.Right: return GoForward;
        case Keys.Alt | Keys.Home: return GoHome;
        case Keys.Control | Keys.Oemcomma: return OpenSettings;
        case Keys.Control | Keys.W: return Close;
        case Keys.Control | Keys.Q: return Quit;
        case Keys.F1: return ShowHelp;
      }
      if (onApp && (keyData & Keys.Modifiers) == Keys.Control)
      {
        var key = keyData & Keys.KeyCode;
        if (key >= Keys.D1 && key <= Keys.D9) return () => GoPage(key - Keys.D1);
      }
      return null;
    }

    /// <summary>A key pressed while the focus is in one of the app's own controls</summary>
    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
      var action = KeyAction(keyData);
      if (action == null) return base.ProcessCmdKey(ref msg, keyData);
      action();
      return true;
    }

    /// <summary>A key pressed in the page: WinForms' WebView2 raises the web view's accelerator keys (Ctrl or Alt with a
    /// key, the function keys) as its KeyDown, and Handled keeps them from the page and the browser (whose own keys are
    /// off). The browser waits while the handler runs, so the action runs after it, on the UI thread (the control's
    /// documentation: WebView2's calls may fail inside it)</summary>
    void WebKeyDown(object sender, KeyEventArgs e)
    {
      var action = KeyAction(e.KeyData);
      if (action == null) return;
      e.Handled = true;
      e.SuppressKeyPress = true;
      // A key held down repeats its KeyDown: once only, but the zoom, which repeats as a browser's does
      var key = e.KeyCode;
      var zoom = key == Keys.Oemplus || key == Keys.Add || key == Keys.OemMinus || key == Keys.Subtract;
      if (!zoom && keyHeld == e.KeyData) return;
      keyHeld = e.KeyData;
      BeginInvokeSafe(action);
    }
    Keys keyHeld = Keys.None;

    // MARK: the menus, from the shell's own navigation (labels and routes)

    static List<Dictionary<string, object>> Items(Dictionary<string, object> d, string key) =>
      d != null && d.TryGetValue(key, out var v) && v is object[] a ? a.OfType<Dictionary<string, object>>().ToList() : new List<Dictionary<string, object>>();

    static string S(Dictionary<string, object> d, string key) => d != null && d.TryGetValue(key, out var v) ? v as string ?? "" : "";
    static bool B(Dictionary<string, object> d, string key) => d != null && d.TryGetValue(key, out var v) && v is bool b && b;

    List<(string label, string route)> CurrentModulePages()
    {
      var modules = Items(navInfo, "modules");
      var current = modules.FirstOrDefault(m => B(m, "current")) ?? modules.FirstOrDefault();
      return Items(current, "pages").Select(p => (S(p, "label"), S(p, "route"))).Where(p => Policy.IsRoute(p.Item2)).ToList();
    }

    static ToolStripMenuItem Item(string text, Action action, string keys = null, bool enabled = true, bool check = false)
    {
      var i = new ToolStripMenuItem(text) { Enabled = enabled, Checked = check };
      if (keys != null) i.ShortcutKeyDisplayString = keys;
      i.Click += (_, __) => action();
      return i;
    }

    static ToolStripMenuItem Header(string text) => new ToolStripMenuItem(text) { Enabled = false };

    void FillAppMenu(ToolStripItemCollection items)
    {
      items.Clear();
      var onApp = nav.OnApp && pageKind == "app";
      var ready = core != null && appUrl != null;
      items.Add(Item("New Chat with MIA Assistant", NewChat, "Ctrl+N", onApp));
      items.Add(Item("Ask MIA Assistant…", FocusAssistant, "Ctrl+Shift+A", onApp));
      items.Add(new ToolStripSeparator());

      var go = new ToolStripMenuItem("Go");
      go.DropDownItems.Add(Item("Back", GoBack, "Alt+Left", core != null && core.CanGoBack));
      go.DropDownItems.Add(Item("Forward", GoForward, "Alt+Right", core != null && core.CanGoForward));
      go.DropDownItems.Add(Item("Home", GoHome, "Alt+Home", ready));
      var modules = Items(navInfo, "modules");
      var active = S(navInfo, "active");
      var current = modules.FirstOrDefault(m => B(m, "current")) ?? modules.FirstOrDefault();
      if (current != null)
      {
        go.DropDownItems.Add(new ToolStripSeparator());
        if (modules.Count > 1) go.DropDownItems.Add(Header(S(current, "label")));
        var pages = CurrentModulePages();
        for (var i = 0; i < pages.Count; i++)
        {
          var route = pages[i].route;
          go.DropDownItems.Add(Item(pages[i].label, () => Command("go", route), i < 9 ? "Ctrl+" + (i + 1) : null, onApp, route == active));
        }
      }
      if (modules.Count > 1)
      {
        go.DropDownItems.Add(new ToolStripSeparator());
        go.DropDownItems.Add(Header("Modules"));
        foreach (var m in modules)
        {
          var key = S(m, "key");
          go.DropDownItems.Add(Item(S(m, "label"), () => { ShowWindow(null); Command("module", key); }, null, onApp, B(m, "current")));
        }
      }
      var shared = Items(navInfo, "shared");
      if (shared.Count > 0)
      {
        go.DropDownItems.Add(new ToolStripSeparator());
        foreach (var p in shared)
        {
          var route = S(p, "route");
          if (!Policy.IsRoute(route)) continue;
          var label = S(p, "label") + (route == "#/approvals" && pending > 0 && Policy.HasApprovals(navInfo) ? " (" + pending + ")" : "");
          go.DropDownItems.Add(Item(label, () => Command("go", route), null, onApp, route == active));
        }
      }
      items.Add(go);

      var view = new ToolStripMenuItem("View");
      if (Policy.HasSidebar(navInfo)) view.DropDownItems.Add(Item("Toggle Sidebar", () => Command("sidebar"), "Ctrl+Shift+B", onApp));
      view.DropDownItems.Add(Item("Toggle MIA Assistant", () => Command("assistant"), "Ctrl+Shift+M", onApp));
      view.DropDownItems.Add(Item("Search", () => Command("search"), "Ctrl+K", onApp));
      view.DropDownItems.Add(new ToolStripSeparator());
      view.DropDownItems.Add(Item("Reload Page", ReloadPage, "F5", ready));
      view.DropDownItems.Add(new ToolStripSeparator());
      view.DropDownItems.Add(Item("Zoom In", () => SetZoom(web.ZoomFactor + 0.1), "Ctrl+=", core != null));
      view.DropDownItems.Add(Item("Zoom Out", () => SetZoom(web.ZoomFactor - 0.1), "Ctrl+-", core != null && web.ZoomFactor > 0.81));
      view.DropDownItems.Add(Item("Actual Size (" + Math.Round(web.ZoomFactor * 100) + "%)", () => SetZoom(1), "Ctrl+0", core != null));
      view.DropDownItems.Add(new ToolStripSeparator());
      view.DropDownItems.Add(Item(fullscreen ? "Exit Full Screen" : "Full Screen", ToggleFullscreen, "F11"));
      items.Add(view);
      items.Add(new ToolStripSeparator());

      items.Add(Item("Print…", () => PrintPage(true), "Ctrl+P", ready));
      items.Add(Item("Print in Portrait…", () => PrintPage(false), "Ctrl+Shift+P", ready));
      items.Add(Item("Open in Browser", OpenInBrowser, "Ctrl+Shift+O", appUrl != null));
      items.Add(new ToolStripSeparator());
      items.Add(Item("Settings…", OpenSettings, "Ctrl+,"));
      items.Add(Item(Env.AppName + " Help", ShowHelp, "F1", Env.PackageDir != null));
      items.Add(Item("Show Log", () => SettingsForm.OpenInNotepad(Env.LogFile)));
      items.Add(new ToolStripSeparator());
      items.Add(Item("Quit " + Env.AppName, Quit, "Ctrl+Q"));
    }

    /// <summary>The notification-area icon's menu, the Dock menu's counterpart</summary>
    void FillTrayMenu(ToolStripItemCollection items)
    {
      items.Clear();
      var onApp = nav.OnApp && pageKind == "app";
      var open = Item("Open " + Env.AppName, () => ShowWindow(null));
      open.Font = new Font(open.Font, FontStyle.Bold);
      items.Add(open);
      var label = HotKeys.Choices.FirstOrDefault(c => c.Id == Prefs.Str(Prefs.QuickAskShortcut))?.Label;
      items.Add(Item("Ask MIA…", () => quickAsk.Present(), label));
      items.Add(Item("New Chat", NewChat, null, onApp));
      // An app with nothing to approve has no drafts' item (nor its separator)
      if (Policy.HasApprovals(navInfo))
      {
        items.Add(new ToolStripSeparator());
        items.Add(Item(pending > 0 ? "Drafts to Approve (" + pending + ")" : "Drafts to Approve", () => ShowWindow("#/approvals"), null, onApp));
      }
      var modules = Items(navInfo, "modules");
      if (modules.Count > 1)
      {
        items.Add(new ToolStripSeparator());
        foreach (var m in modules)
        {
          var key = S(m, "key");
          items.Add(Item(S(m, "label"), () => { ShowWindow(null); Command("module", key); }, null, onApp, B(m, "current")));
        }
      }
      items.Add(new ToolStripSeparator());
      items.Add(Item("Settings…", OpenSettings));
      items.Add(Item("Quit " + Env.AppName, Quit));
    }

    // MARK: the window's place and size, remembered

    void SavePlace()
    {
      var b = fullscreen ? beforeFullscreen : WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
      if (b.Width <= 0 || b.Height <= 0) return;
      Prefs.Set(Prefs.WindowBounds, string.Join(",", b.X, b.Y, b.Width, b.Height), false);
      Prefs.Set(Prefs.WindowMaximized, fullscreen ? stateBeforeFullscreen == FormWindowState.Maximized : WindowState == FormWindowState.Maximized, false);
    }

    void RestorePlace()
    {
      var parts = Prefs.Str(Prefs.WindowBounds).Split(',');
      if (parts.Length == 4 && parts.All(p => int.TryParse(p, out _)))
      {
        var r = new Rectangle(int.Parse(parts[0]), int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3]));
        // Only where a screen still is (a second screen may have gone)
        if (Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(r) && Rectangle.Intersect(s.WorkingArea, r).Width >= 200 && Rectangle.Intersect(s.WorkingArea, r).Height >= 100))
        {
          Bounds = r;
          return;
        }
      }
      var area = Screen.PrimaryScreen.WorkingArea;
      var scale = DeviceDpi / 96.0;
      var w = Math.Min(area.Width, (int)(1360 * scale));
      var h = Math.Min(area.Height, (int)(860 * scale));
      Bounds = new Rectangle(area.Left + (area.Width - w) / 2, area.Top + (area.Height - h) / 2, w, h);
    }

    // MARK: no web view (no runtime, or it failed): the app in the browser instead

    void ShowMissing(string text, bool offerRuntime)
    {
      loading.Visible = false;
      missing = new Panel { Dock = DockStyle.Fill, BackColor = Color.White, Padding = new Padding(40) };
      var label = new Label { Text = text, AutoSize = true, MaximumSize = new Size(560, 0), Font = new Font("Segoe UI", 10.5f), Location = new Point(40, 40) };
      var row = new FlowLayoutPanel { AutoSize = true, Location = new Point(40, 40) };
      var browser = new Button { Text = "Open in Browser", AutoSize = true, Enabled = false, Name = "browser" };
      browser.Click += (_, __) => { if (appUrl != null) OpenOutside(appUrl); };
      row.Controls.Add(browser);
      if (offerRuntime)
      {
        var get = new Button { Text = "Get the WebView2 Runtime", AutoSize = true };
        get.Click += (_, __) => OpenOutside(new Uri("https://go.microsoft.com/fwlink/p/?LinkId=2124703"));
        row.Controls.Add(get);
      }
      var quit = new Button { Text = "Quit", AutoSize = true };
      quit.Click += (_, __) => Quit();
      row.Controls.Add(quit);
      missing.Controls.Add(label);
      missing.Controls.Add(row);
      missing.Layout += (_, __) => row.Location = new Point(40, label.Bottom + 20);
      Controls.Add(missing);
      missing.BringToFront();
      Reveal();
    }

    void UpdateMissing()
    {
      if (missing?.Controls.Find("browser", true).FirstOrDefault() is Button b) b.Enabled = appUrl != null;
    }

    protected override void Dispose(bool disposing)
    {
      if (disposing)
      {
        quickAsk.Dispose();
        settings?.Dispose();
        appMenu.Dispose();
        trayMenu.Dispose();
        tips.Dispose();
      }
      base.Dispose(disposing);
    }
  }
}
