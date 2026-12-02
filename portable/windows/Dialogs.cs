// The app's dialogs (kit: portable/windows, F-170): the pages' alert, confirm and prompt, and the app's own questions,
// as small windows of the app's own rather than MessageBox, so that Quit can end every one that is open (a page's
// dialog gets its answer, once), as the Mac app ends its sheets (F-160). On another site a page's dialog says which
// site it comes from: a sign-in page's text must never pass for the app's own.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;

namespace MiaDesktop
{
  sealed class Dialog : Form
  {
    static readonly List<Dialog> open = new List<Dialog>();
    readonly TextBox input;
    public int Choice { get; private set; } = -1;
    public string Text2 => input?.Text;

    Dialog(string title, string heading, string message, string[] buttons, string promptDefault)
    {
      Text = title;
      FormBorderStyle = FormBorderStyle.FixedDialog;
      MaximizeBox = false;
      MinimizeBox = false;
      ShowInTaskbar = false;
      StartPosition = FormStartPosition.CenterParent;
      AutoScaleDimensions = new SizeF(96f, 96f);
      AutoScaleMode = AutoScaleMode.Dpi;
      Font = new Font("Segoe UI", 9f);
      BackColor = Color.White;
      var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, AutoSize = true, Padding = new Padding(16) };
      if (!string.IsNullOrEmpty(heading))
        layout.Controls.Add(new Label { Text = heading, AutoSize = true, MaximumSize = new Size(460, 0), Font = new Font("Segoe UI", 11f, FontStyle.Bold), Margin = new Padding(0, 0, 0, 8) });
      if (!string.IsNullOrEmpty(message))
        layout.Controls.Add(new Label { Text = message, AutoSize = true, MaximumSize = new Size(460, 0), Margin = new Padding(0, 0, 0, 12) });
      if (promptDefault != null)
      {
        input = new TextBox { Text = promptDefault, Width = 440, Margin = new Padding(0, 0, 0, 12) };
        layout.Controls.Add(input);
      }
      var row = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, AutoSize = true, Dock = DockStyle.Fill, Margin = new Padding(0) };
      // The first button is the default; they are shown right to left, the default rightmost-but-first as Windows does
      for (var i = buttons.Length - 1; i >= 0; i--)
      {
        var index = i;
        var b = new Button { Text = buttons[i], AutoSize = true, MinimumSize = new Size(88, 0), Margin = new Padding(8, 0, 0, 0) };
        b.Click += (_, __) => { Choice = index; Close(); };
        row.Controls.Add(b);
        if (i == 0) AcceptButton = b;
        if (i == buttons.Length - 1 && buttons.Length > 1) CancelButton = b;
      }
      layout.Controls.Add(row);
      Controls.Add(layout);
      AutoSize = true;
      AutoSizeMode = AutoSizeMode.GrowAndShrink;
    }

    protected override void OnShown(EventArgs e)
    {
      base.OnShown(e);
      input?.Focus();
      input?.SelectAll();
    }

    /// <summary>Shows a dialog over the owner and returns the button chosen (0 the first, -1 none: closed, or ended by
    /// Quit) and the text typed in a prompt</summary>
    public static (int choice, string text) Ask(IWin32Window owner, string title, string heading, string message, string[] buttons, string promptDefault = null)
    {
      using (var d = new Dialog(title, heading, message, buttons, promptDefault))
      {
        open.Add(d);
        try
        {
          if (owner is Form f && f.Visible) d.ShowDialog(owner);
          else
          {
            d.StartPosition = FormStartPosition.CenterScreen;
            d.ShowDialog();
          }
        }
        finally { open.Remove(d); }
        return (d.Choice, d.Choice == 0 ? d.Text2 : null);
      }
    }

    /// <summary>Quit: every open dialog ends as cancelled</summary>
    public static void EndAll()
    {
      foreach (var d in open.ToArray())
      {
        d.Choice = -1;
        try { d.Close(); } catch { /* gone */ }
      }
    }

    public static bool AnyOpen => open.Count > 0;
  }
}
