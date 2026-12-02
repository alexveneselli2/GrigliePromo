// The Settings window (kit: portable/windows, F-170): the person's own choices for this Windows app. The server's
// settings (the Claude API key, the database, the port) stay in settings.env, which a button opens in Notepad; they
// apply after Quit and reopen. Start with Windows is the Run key of the person's own registry (HKCU), turned on by their
// click only, and pointed at the running build at each start. Remove App Files, for a copy the single exe unpacked, quits
// and removes the unpacked builds (and, if asked, the settings, data and sign-in) once the app has ended.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MiaDesktop
{
  sealed class SettingsForm : Form
  {
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    readonly Func<string> hotKeyStatus;
    readonly Label shortcutNote = new Label { AutoSize = true, ForeColor = Color.FromArgb(0x5f, 0x5f, 0x5f), MaximumSize = new Size(480, 0) };
    RemovalDialog removal;

    /// <param name="approvals">The app has drafts to approve (Policy.HasApprovals on the shell's navigation, read when
    /// the window opens): without them there is no taskbar badge to switch</param>
    public SettingsForm(string address, Func<string> hotKeyStatus, Icon icon, bool approvals)
    {
      this.hotKeyStatus = hotKeyStatus;
      Text = Env.AppName + " Settings";
      Icon = icon;
      FormBorderStyle = FormBorderStyle.FixedDialog;
      MaximizeBox = false;
      MinimizeBox = false;
      StartPosition = FormStartPosition.CenterParent;
      AutoScaleDimensions = new SizeF(96f, 96f);
      AutoScaleMode = AutoScaleMode.Dpi;
      Font = new Font("Segoe UI", 9f);
      BackColor = Color.White;
      AutoSize = true;
      AutoSizeMode = AutoSizeMode.GrowAndShrink;

      var layout = new TableLayoutPanel { ColumnCount = 1, AutoSize = true, Padding = new Padding(18), Dock = DockStyle.Fill };
      Label Heading(string t) => new Label { Text = t, AutoSize = true, Font = new Font("Segoe UI", 10.5f, FontStyle.Bold), Margin = new Padding(0, 14, 0, 6) };
      Label Note(string t) => new Label { Text = t, AutoSize = true, ForeColor = Color.FromArgb(0x5f, 0x5f, 0x5f), MaximumSize = new Size(480, 0), Margin = new Padding(0, 2, 0, 4) };
      CheckBox Box(string t, string pref)
      {
        var b = new CheckBox { Text = t, AutoSize = true, Checked = Prefs.Bool(pref), Margin = new Padding(0, 3, 0, 3) };
        b.CheckedChanged += (_, __) => Prefs.Set(pref, b.Checked);
        return b;
      }

      var atLogin = new CheckBox { Text = "Start " + Env.AppName + " when I sign in to Windows", AutoSize = true, Checked = StartsWithWindows(), Margin = new Padding(0, 0, 0, 3) };
      atLogin.CheckedChanged += (_, __) => { SetStartsWithWindows(atLogin.Checked); atLogin.Checked = StartsWithWindows(); };
      layout.Controls.Add(atLogin);
      layout.Controls.Add(Box("Reopen the last page after signing in", Prefs.RestoreLastPage));
      layout.Controls.Add(Box("Use the standard Windows title bar", Prefs.StandardTitleBar));
      layout.Controls.Add(Note("The app's top bar is its title bar. Turn this on if moving or resizing the window by it does not work on this PC."));

      layout.Controls.Add(Heading("Ask MIA from anywhere"));
      var shortcut = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 220 };
      shortcut.Items.Add("Off");
      foreach (var c in HotKeys.Choices) shortcut.Items.Add(c.Label);
      var current = Prefs.Str(Prefs.QuickAskShortcut);
      shortcut.SelectedIndex = 0;
      for (var i = 0; i < HotKeys.Choices.Length; i++) if (HotKeys.Choices[i].Id == current) shortcut.SelectedIndex = i + 1;
      shortcut.SelectedIndexChanged += (_, __) =>
      {
        Prefs.Set(Prefs.QuickAskShortcut, shortcut.SelectedIndex == 0 ? "off" : HotKeys.Choices[shortcut.SelectedIndex - 1].Id);
        shortcutNote.Text = this.hotKeyStatus();
      };
      layout.Controls.Add(shortcut);
      shortcutNote.Text = hotKeyStatus();
      layout.Controls.Add(shortcutNote);
      layout.Controls.Add(Note("The shortcut opens a field over any app. The question goes to MIA Assistant in this window, as if typed there."));

      layout.Controls.Add(Heading("Notifications"));
      layout.Controls.Add(Box("Tell me when MIA Assistant answers while I'm in another app", Prefs.NotifyAnswers));
      if (approvals) layout.Controls.Add(Box("Show the drafts to approve on the taskbar button", Prefs.TaskbarBadge));
      layout.Controls.Add(Note("Notifications say only that an answer is ready" + (approvals ? " and how many drafts wait" : "") + ". Windows Settings, System, Notifications turns them off or on."));

      layout.Controls.Add(Heading("Server"));
      layout.Controls.Add(Note("Address: " + address));
      var buttons = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 4, 0, 0) };
      Button Action(string t, Action a)
      {
        var b = new Button { Text = t, AutoSize = true, Margin = new Padding(0, 0, 8, 0) };
        b.Click += (_, __) => a();
        return b;
      }
      buttons.Controls.Add(Action("Edit Server Settings…", () => OpenInNotepad(Env.SettingsFile)));
      buttons.Controls.Add(Action("Show Data Folder", ShowDataFolder));
      buttons.Controls.Add(Action("Show Log", () => OpenInNotepad(Env.LogFile)));
      layout.Controls.Add(buttons);
      layout.Controls.Add(Note("The Claude API key, the database and the port live in settings.env. A change applies after you quit " + Env.AppName + " and open it again."));

      // A copy the single exe unpacked (none for an installed copy: Installed apps removes that one)
      if (Env.UnpackedRoot != null)
      {
        layout.Controls.Add(Heading("App Files"));
        layout.Controls.Add(Note(Env.AppName + " runs from the files its .exe unpacked in " + Env.UnpackedRoot + ". Remove App Files quits " + Env.AppName + " and removes them; the .exe stays yours to delete."));
        var remove = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 4, 0, 0) };
        remove.Controls.Add(Action("Remove App Files…", ConfirmRemoval));
        layout.Controls.Add(remove);
      }
      Controls.Add(layout);
      FormClosing += (_, __) => { try { removal?.Close(); } catch { /* gone */ } };
    }

    /// <summary>Remove App Files, after the person confirms: Start with Windows off, then Quit; Program starts the
    /// clean-up once the app has ended (a running program's folder cannot be removed)</summary>
    void ConfirmRemoval()
    {
      bool alsoData;
      using (var d = new RemovalDialog(Icon, Env.RemovalTargets(true)))
      {
        removal = d;
        try { if (d.ShowDialog(this) != DialogResult.OK) return; }
        finally { removal = null; }
        alsoData = d.AlsoData;
      }
      var targets = Env.RemovalTargets(alsoData);
      if (targets.Length == 0) { Env.Log("remove app files: no folder of the app's own here"); return; }
      SetStartsWithWindows(false);
      Program.RemoveAtQuit = targets;
      Env.Log("remove app files: confirmed" + (alsoData ? ", with the settings, data and sign-in" : ""));
      if (Owner is MainForm main) main.Quit(); else Application.Exit();
    }

    public static bool StartsWithWindows()
    {
      try
      {
        using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) return k?.GetValue(Env.AppName) is string;
      }
      catch { return false; }
    }

    static void SetStartsWithWindows(bool on)
    {
      try
      {
        using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
        {
          if (on) k.SetValue(Env.AppName, Policy.RunValue(Application.ExecutablePath));
          else k.DeleteValue(Env.AppName, false);
        }
        Env.Log("start with Windows: " + (on ? "on" : "off"));
      }
      catch (Exception e)
      {
        Env.Log("start with Windows not changed: " + e.GetType().Name);
      }
    }

    /// <summary>At each start: an existing Run value is pointed at the running program (Policy.RepointRunValue), so a
    /// newer build that removed an older one's folder still starts with Windows; none is ever created here</summary>
    public static void FollowStartWithWindows()
    {
      try
      {
        using (var k = Registry.CurrentUser.OpenSubKey(RunKey, true))
        {
          var next = Policy.RepointRunValue(k?.GetValue(Env.AppName) as string, Application.ExecutablePath);
          if (k == null || next == null) return;
          k.SetValue(Env.AppName, next);
          Env.Log("start with Windows: pointed at the running build");
        }
      }
      catch (Exception e)
      {
        Env.Log("start with Windows not re-pointed: " + e.GetType().Name);
      }
    }

    public static void OpenInNotepad(string file)
    {
      if (!System.IO.File.Exists(file)) { System.Media.SystemSounds.Beep.Play(); return; }
      try { Process.Start(new ProcessStartInfo("notepad.exe", "\"" + file + "\"") { UseShellExecute = false }); }
      catch (Exception e) { Env.Log("notepad: " + e.GetType().Name); }
    }

    public static void ShowDataFolder()
    {
      var data = System.IO.Path.Combine(Env.SupportDir, "data");
      var target = System.IO.Directory.Exists(data) ? data : Env.SupportDir;
      try { Process.Start(new ProcessStartInfo("explorer.exe", "\"" + target + "\"") { UseShellExecute = false }); }
      catch (Exception e) { Env.Log("explorer: " + e.GetType().Name); }
    }
  }

  /// <summary>Remove App Files' question: the folders it removes, the box for the settings, data and sign-in (which an
  /// installed copy shares), and the .exe left to the person. Cancel is the default.</summary>
  sealed class RemovalDialog : Form
  {
    readonly CheckBox alsoData;
    public bool AlsoData => alsoData.Checked;

    /// <param name="targets">Policy.RemovalTargets with alsoData: the builds' folder first, then the two the box adds</param>
    public RemovalDialog(Icon icon, string[] targets)
    {
      Text = Env.AppName;
      Icon = icon;
      FormBorderStyle = FormBorderStyle.FixedDialog;
      MaximizeBox = false;
      MinimizeBox = false;
      ShowInTaskbar = false;
      StartPosition = FormStartPosition.CenterParent;
      AutoScaleDimensions = new SizeF(96f, 96f);
      AutoScaleMode = AutoScaleMode.Dpi;
      Font = new Font("Segoe UI", 9f);
      BackColor = Color.White;
      AutoSize = true;
      AutoSizeMode = AutoSizeMode.GrowAndShrink;

      var layout = new TableLayoutPanel { ColumnCount = 1, AutoSize = true, Padding = new Padding(16), Dock = DockStyle.Fill };
      Label Line(string t, int below) => new Label { Text = t, AutoSize = true, MaximumSize = new Size(480, 0), Margin = new Padding(0, 0, 0, below) };
      layout.Controls.Add(new Label { Text = "Remove " + Env.AppName + "'s app files?", AutoSize = true, MaximumSize = new Size(480, 0), Font = new Font("Segoe UI", 11f, FontStyle.Bold), Margin = new Padding(0, 0, 0, 8) });
      layout.Controls.Add(Line(Env.AppName + " quits, then removes every version its .exe unpacked on this PC, and turns off Start with Windows:", 4));
      layout.Controls.Add(Line(targets.Length > 0 ? targets[0] : "", 10));
      alsoData = new CheckBox { Text = "Also remove my settings, data and sign-in (an installed copy shares them)", AutoSize = true, Margin = new Padding(0, 0, 0, 4) };
      layout.Controls.Add(alsoData);
      if (targets.Length > 1)
        layout.Controls.Add(Line("With this box ticked, also:\n" + string.Join("\n", targets, 1, targets.Length - 1), 10));
      layout.Controls.Add(Line("The .exe you started " + Env.AppName + " from is yours: delete it yourself when you no longer need it.", 12));

      var row = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, AutoSize = true, Dock = DockStyle.Fill, Margin = new Padding(0) };
      var cancel = new Button { Text = "Cancel", AutoSize = true, MinimumSize = new Size(88, 0), Margin = new Padding(8, 0, 0, 0), DialogResult = DialogResult.Cancel };
      var remove = new Button { Text = "Remove and Quit", AutoSize = true, MinimumSize = new Size(88, 0), Margin = new Padding(8, 0, 0, 0), DialogResult = DialogResult.OK };
      row.Controls.Add(cancel);
      row.Controls.Add(remove);
      layout.Controls.Add(row);
      Controls.Add(layout);
      AcceptButton = cancel;
      CancelButton = cancel;
      ActiveControl = cancel;
    }
  }
}
