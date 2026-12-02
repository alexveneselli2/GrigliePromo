// The app's surroundings on the taskbar (kit: portable/windows, F-170), the Mac's Dock counterparts:
// - the taskbar button's overlay icon counts the drafts waiting for approval (the shell's own count), unless the person
//   turns it off;
// - the notification-area icon: closing the window hides it there, a click shows it again, and its menu is the Dock
//   menu's (Ask MIA…, New Chat, Drafts to Approve, the modules, Settings, Quit);
// - a notification when MIA Assistant has answered while the person is elsewhere: the icon's balloon, which Windows 10
//   and 11 show as a toast with the app's name, no AppUserModelID needed. Generic text only (Policy.AnswerBody): never
//   the answer, a figure or a name, since notifications stay in the notification centre outside the app.
// In a self-test nothing is posted: the notifications are recorded.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MiaDesktop
{
  sealed class Tray : IDisposable
  {
    readonly NotifyIcon icon;
    readonly Form window;
    Native.ITaskbarList3 taskbar;
    bool taskbarReady;
    string badgeShown;
    IntPtr badgeIcon = IntPtr.Zero;
    public readonly List<Dictionary<string, string>> Recorded = new List<Dictionary<string, string>>();
    public event Action Open;

    public Tray(Form window, Icon appIcon, ContextMenuStrip menu)
    {
      this.window = window;
      icon = new NotifyIcon { Icon = appIcon, Text = Trim(Env.AppName), ContextMenuStrip = menu, Visible = true };
      icon.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Open?.Invoke(); };
      icon.BalloonTipClicked += (_, __) => Open?.Invoke();
    }

    static string Trim(string s) => s.Length > 63 ? s.Substring(0, 63) : s;

    /// <summary>Windows says the window's taskbar button exists ("TaskbarButtonCreated"): the overlay can go on it</summary>
    public void TaskbarButtonCreated()
    {
      try
      {
        taskbar = (Native.ITaskbarList3)new Native.TaskbarList();
        taskbar.HrInit();
        taskbarReady = true;
        badgeShown = null;
      }
      catch (Exception e)
      {
        taskbarReady = false;
        Env.Log("taskbar badge off: " + e.GetType().Name);
      }
    }

    public void SetBadge(int pending)
    {
      var text = Prefs.Bool(Prefs.TaskbarBadge) ? Policy.BadgeText(pending) : null;
      icon.Text = Trim(pending > 0 ? Env.AppName + ": " + (pending == 1 ? "1 draft" : pending + " drafts") + " to approve" : Env.AppName);
      if (!taskbarReady || text == badgeShown) return;
      try
      {
        var old = badgeIcon;
        badgeIcon = text == null ? IntPtr.Zero : DrawBadge(text, window.DeviceDpi);
        taskbar.SetOverlayIcon(window.Handle, badgeIcon, text == null ? null : (pending == 1 ? "1 draft to approve" : pending + " drafts to approve"));
        if (old != IntPtr.Zero) Native.DestroyIcon(old);
        badgeShown = text;
      }
      catch (Exception e)
      {
        Env.Log("taskbar badge: " + e.GetType().Name);
        taskbarReady = false;
      }
    }

    /// <summary>A round badge with the count, in the app's accent, at the overlay's size (16 px at 100%)</summary>
    static IntPtr DrawBadge(string text, int dpi)
    {
      var size = Math.Max(16, (int)Math.Round(16 * dpi / 96.0));
      using (var bmp = new Bitmap(size, size))
      {
        using (var g = Graphics.FromImage(bmp))
        {
          g.SmoothingMode = SmoothingMode.AntiAlias;
          g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
          g.Clear(Color.Transparent);
          using (var fill = new SolidBrush(Color.FromArgb(0xc4, 0x2b, 0x1c))) g.FillEllipse(fill, 0, 0, size - 1, size - 1);
          using (var font = new Font("Segoe UI", size * (text.Length > 1 ? 0.42f : 0.55f), FontStyle.Bold, GraphicsUnit.Pixel))
          using (var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            g.DrawString(text, font, Brushes.White, new RectangleF(0, 0, size, size), format);
        }
        return bmp.GetHicon();
      }
    }

    public void Notify(string title, string body)
    {
      if (Env.IsSelfTest)
      {
        Recorded.Add(new Dictionary<string, string> { { "title", title }, { "body", body } });
        return;
      }
      try { icon.ShowBalloonTip(8000, title, body, ToolTipIcon.None); }
      catch (Exception e) { Env.Log("notification: " + e.GetType().Name); }
    }

    public void Dispose()
    {
      icon.Visible = false;
      icon.Dispose();
      if (badgeIcon != IntPtr.Zero) Native.DestroyIcon(badgeIcon);
      if (taskbar != null) Marshal.ReleaseComObject(taskbar);
    }
  }
}
