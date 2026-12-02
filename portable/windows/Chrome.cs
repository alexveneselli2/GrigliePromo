// The window's caption buttons on the app's own pages (kit: portable/windows, F-170). There the title bar is the page's
// top bar (MainForm's WM_NCCALCSIZE takes the caption away and keeps the side and bottom borders); the app draws the
// buttons over the page's top right corner, in Windows 11's shape: the app's menu (…), minimise, maximise or restore,
// close. Their height follows the top bar (the page says its height, times the zoom); their width does not, so the
// page's room for them (the bridge's --desktop-inset-right) grows as the zoom shrinks (Policy.InsetRight). On any other
// site (the sign-in) the window has Windows' own title bar and buttons, and this control is hidden.
using System;
using System.Drawing;
using System.Drawing.Text;
using System.Windows.Forms;

namespace MiaDesktop
{
  sealed class CaptionBar : Control
  {
    public enum Part { None = -1, Menu = 0, Minimize = 1, Maximize = 2, Close = 3 }
    public const int ButtonWidth = 46;
    public const int Count = 4;
    /// <summary>The logical width all the buttons take, before the screen's scale</summary>
    public static int LogicalWidth => ButtonWidth * Count;

    Part hover = Part.None, pressed = Part.None;
    bool active = true;
    bool maximized;
    Font glyphs;
    public event Action<Part> Clicked;

    public CaptionBar()
    {
      SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
      BackColor = Color.White;
      TabStop = false;
      AccessibleRole = AccessibleRole.TitleBar;
      AccessibleName = "Window controls";
      // Segoe Fluent Icons on Windows 11, Segoe MDL2 Assets on Windows 10
      foreach (var family in new[] { "Segoe Fluent Icons", "Segoe MDL2 Assets" })
      {
        using (var installed = new InstalledFontCollection())
          foreach (var f in installed.Families)
            if (f.Name == family && glyphs == null) glyphs = new Font(family, 7.5f);
      }
    }

    public bool WindowActive { set { if (active != value) { active = value; Invalidate(); } } }
    public bool Maximized { set { if (maximized != value) { maximized = value; Invalidate(); } } }

    Part At(Point p)
    {
      if (!ClientRectangle.Contains(p)) return Part.None;
      var w = Width / (float)Count;
      return (Part)Math.Min(Count - 1, (int)(p.X / w));
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
      var h = At(e.Location);
      if (h != hover) { hover = h; Invalidate(); }
      base.OnMouseMove(e);
    }

    protected override void OnMouseLeave(EventArgs e)
    {
      hover = Part.None;
      Invalidate();
      base.OnMouseLeave(e);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
      if (e.Button == MouseButtons.Left) { pressed = At(e.Location); Invalidate(); }
      base.OnMouseDown(e);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
      var was = pressed;
      pressed = Part.None;
      Invalidate();
      if (e.Button == MouseButtons.Left && was != Part.None && At(e.Location) == was) Clicked?.Invoke(was);
      base.OnMouseUp(e);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
      var g = e.Graphics;
      g.Clear(BackColor);
      var w = Width / (float)Count;
      for (var i = 0; i < Count; i++)
      {
        var part = (Part)i;
        var r = new RectangleF(i * w, 0, w, Height);
        var isClose = part == Part.Close;
        if (part == hover || part == pressed)
        {
          var back = isClose ? (part == pressed ? Color.FromArgb(0xc8, 0x3c, 0x31) : Color.FromArgb(0xc4, 0x2b, 0x1c)) : Color.FromArgb(part == pressed ? 0x10 : 0x0a, 0, 0, 0);
          using (var b = new SolidBrush(back)) g.FillRectangle(b, r);
        }
        var fore = isClose && (part == hover || part == pressed) ? Color.White : active ? Color.FromArgb(0x1a, 0x1a, 0x1a) : Color.FromArgb(0x8a, 0x8a, 0x8a);
        var glyph = part == Part.Menu ? "" : part == Part.Minimize ? "" : part == Part.Maximize ? (maximized ? "" : "") : "";
        var fallback = part == Part.Menu ? "…" : part == Part.Minimize ? "–" : part == Part.Maximize ? (maximized ? "❐" : "☐") : "✕";
        var font = glyphs ?? Font;
        TextRenderer.DrawText(g, glyphs != null ? glyph : fallback, font, Rectangle.Round(r), fore, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
      }
    }

    /// <summary>The tooltip a person sees over each button</summary>
    public static string Tip(Part p) => p == Part.Menu ? "Menu" : p == Part.Minimize ? "Minimize" : p == Part.Maximize ? "Maximize" : p == Part.Close ? "Close" : "";

    protected override void Dispose(bool disposing)
    {
      if (disposing) glyphs?.Dispose();
      base.Dispose(disposing);
    }
  }
}
