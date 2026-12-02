// Ask MIA from anywhere (kit: portable/windows, F-170): a system-wide shortcut opens a small field over whatever app is
// in front, as PowerToys Run does. Enter sends the question through the page's own MIA Assistant (Shell.command "ask"),
// so the session, the audit and the approvals are the ones the panel's own chat uses; the window comes forward with the
// answer. RegisterHotKey needs no permission and, unlike the Mac's Carbon, refuses keys another app holds, so Settings
// says so. In a self-test none is registered.
using System;
using System.Drawing;
using System.Windows.Forms;

namespace MiaDesktop
{
  sealed class HotKeys
  {
    public sealed class Choice
    {
      public string Id, Label;
      public uint Modifiers, Key;
    }
    const uint MOD_ALT = 0x1, MOD_CONTROL = 0x2, MOD_SHIFT = 0x4, MOD_NOREPEAT = 0x4000;
    /// <summary>Ctrl+Alt+M by default (the Mac's ⌃⌥M). Alt+Space is the window menu's, Win+… mostly Windows' own.
    /// On a keyboard with AltGr, Ctrl+Alt is AltGr: M types no character on the usual European layouts.</summary>
    public const string DefaultChoice = "ctrl-alt-m";
    public static readonly Choice[] Choices =
    {
      new Choice { Id = "ctrl-alt-m", Label = "Ctrl+Alt+M", Modifiers = MOD_CONTROL | MOD_ALT, Key = (uint)Keys.M },
      new Choice { Id = "ctrl-shift-alt-m", Label = "Ctrl+Shift+Alt+M", Modifiers = MOD_CONTROL | MOD_SHIFT | MOD_ALT, Key = (uint)Keys.M },
      new Choice { Id = "ctrl-alt-space", Label = "Ctrl+Alt+Space", Modifiers = MOD_CONTROL | MOD_ALT, Key = (uint)Keys.Space },
      new Choice { Id = "ctrl-shift-space", Label = "Ctrl+Shift+Space", Modifiers = MOD_CONTROL | MOD_SHIFT, Key = (uint)Keys.Space },
    };
    const int Id = 0x4D49;  // "MI"
    IntPtr owner;
    bool registered;
    /// <summary>What happened at the last registration, for Settings</summary>
    public string Status { get; private set; } = "Off";

    public bool Apply(IntPtr window, string id)
    {
      Unregister();
      owner = window;
      if (Env.IsSelfTest) { Status = "Off in a self-test"; return false; }
      Choice c = null;
      foreach (var x in Choices) if (x.Id == id) c = x;
      if (c == null) { Status = "Off"; return false; }
      registered = Native.RegisterHotKey(window, Id, c.Modifiers | MOD_NOREPEAT, c.Key);
      Status = registered ? c.Label + " is set." : c.Label + " is taken by another app: choose another.";
      Env.Log("shortcut: " + Status);
      return registered;
    }

    public static bool IsOurs(Message m) => m.Msg == Native.WM_HOTKEY && m.WParam.ToInt32() == Id;

    public void Unregister()
    {
      if (registered) Native.UnregisterHotKey(owner, Id);
      registered = false;
    }
  }

  /// <summary>The floating field: borderless, topmost, out of the taskbar; Enter asks, Esc or a click elsewhere closes</summary>
  sealed class QuickAskForm : Form
  {
    readonly TextBox field = new TextBox();
    readonly Label hint = new Label();
    public event Action<string> Submitted;

    public QuickAskForm(Icon icon)
    {
      FormBorderStyle = FormBorderStyle.None;
      ShowInTaskbar = false;
      TopMost = true;
      StartPosition = FormStartPosition.Manual;
      KeyPreview = true;
      BackColor = Color.White;
      Padding = new Padding(1);
      AutoScaleMode = AutoScaleMode.Dpi;
      Text = "Ask MIA";
      var scale = DeviceDpi / 96f;
      ClientSize = new Size((int)(640 * scale), (int)(96 * scale));
      var picture = new PictureBox { Image = icon?.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Bounds = new Rectangle((int)(18 * scale), (int)(20 * scale), (int)(36 * scale), (int)(36 * scale)) };
      field.BorderStyle = BorderStyle.None;
      field.Font = new Font("Segoe UI", 18f);
      field.Bounds = new Rectangle((int)(66 * scale), (int)(20 * scale), ClientSize.Width - (int)(84 * scale), (int)(36 * scale));
      field.Anchor = AnchorStyles.Left | AnchorStyles.Right | AnchorStyles.Top;
      SetCue(field, "Ask MIA Assistant…");
      hint.Text = "Enter asks MIA Assistant in " + Env.AppName + " · Esc closes";
      hint.ForeColor = Color.FromArgb(0x5f, 0x5f, 0x5f);
      hint.Font = new Font("Segoe UI", 9f);
      hint.AutoSize = true;
      hint.Location = new Point((int)(66 * scale), (int)(62 * scale));
      Controls.Add(picture);
      Controls.Add(field);
      Controls.Add(hint);
      Paint += (_, e) => ControlPaint.DrawBorder(e.Graphics, ClientRectangle, Color.FromArgb(0xc8, 0xc8, 0xc8), ButtonBorderStyle.Solid);
    }

    const int EM_SETCUEBANNER = 0x1501;
    static void SetCue(TextBox box, string text) => box.HandleCreated += (_, __) => Native.SendMessageText(box.Handle, EM_SETCUEBANNER, (IntPtr)1, text);

    protected override CreateParams CreateParams
    {
      get
      {
        var cp = base.CreateParams;
        cp.ClassStyle |= 0x20000;  // CS_DROPSHADOW
        return cp;
      }
    }

    /// <summary>In the middle of the screen with the pointer, a third of the way down</summary>
    public void Present()
    {
      var area = Screen.FromPoint(Cursor.Position).WorkingArea;
      Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + area.Height / 3 - Height / 2);
      field.Text = "";
      Show();
      Activate();
      Native.SetForegroundWindow(Handle);
      field.Focus();
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
      if (e.KeyCode == Keys.Escape) { Hide(); e.Handled = true; e.SuppressKeyPress = true; return; }
      if (e.KeyCode == Keys.Enter)
      {
        e.Handled = true;
        e.SuppressKeyPress = true;
        var text = field.Text.Trim();
        if (text.Length == 0) return;
        Hide();
        Submitted?.Invoke(text);
        return;
      }
      base.OnKeyDown(e);
    }

    protected override void OnDeactivate(EventArgs e)
    {
      base.OnDeactivate(e);
      Hide();
    }
  }
}
