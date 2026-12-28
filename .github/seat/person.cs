// 사람 흉내: 자기 창에 쉬지 않고 a를 치며 앞 창 · 마우스 · 글자를 지켜본다. 재는 대상 창(forms · wpf)도 여기서 띄운다
using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Text.RegularExpressions; using System.Threading;
using System.Windows.Automation; using F = System.Windows.Forms; using W = System.Windows; using WC = System.Windows.Controls;
static class Person {
  [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; public uint p1, p2; }
  [StructLayout(LayoutKind.Sequential)] struct IN { public uint type; public KI ki; }
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32")] static extern bool GetCursorPos(out PT p);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern void mouse_event(uint f, int x, int y, int d, IntPtr e);
  [DllImport("user32")] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  static string Title(IntPtr h) { var s = new StringBuilder(300); GetWindowTextW(h, s, 300); return s.ToString(); }
  static void Key(ushort vk) { var i = new IN[2]; i[0].type = 1; i[0].ki.vk = vk; i[1].type = 1; i[1].ki.vk = vk; i[1].ki.flags = 2; SendInput(2, i, Marshal.SizeOf(typeof(IN))); }
  [STAThread] static int Main(string[] a) {
    Console.OutputEncoding = new UTF8Encoding(false);
    if (a[0] == "forms") { int c = 0, k = 0, w = 0; var f = new F.Form { StartPosition = F.FormStartPosition.Manual, Left = 330, Top = 30, Width = 660, Height = 680 };
      var b = new F.Button { Text = "BTN", Dock = F.DockStyle.Top, Height = 250 }; var t = new F.TextBox { Multiline = true, AccessibleName = "TXT", Dock = F.DockStyle.Fill };
      var m = new F.ComboBox { AccessibleName = "CMB", Dock = F.DockStyle.Bottom, DropDownStyle = F.ComboBoxStyle.DropDownList }; m.Items.AddRange(new object[] { "a", "b" }); m.SelectedIndex = 0;
      Action s = () => f.Text = "M c=" + c + " t=" + Regex.Replace(t.Text, "\\s", "") + " k=" + k + " w=" + w + " s=" + m.Text;
      b.Click += (o, e) => { c++; s(); }; t.TextChanged += (o, e) => s(); m.SelectedIndexChanged += (o, e) => s(); t.KeyDown += (o, e) => { if (e.KeyCode == F.Keys.Enter) { k++; s(); } }; t.MouseWheel += (o, e) => { w++; s(); };
      f.Controls.Add(t); f.Controls.Add(m); f.Controls.Add(b); s(); F.Application.Run(f); return 0; }
    if (a[0] == "wpf") { int c = 0, k = 0, w = 0; var f = new W.Window { WindowStartupLocation = W.WindowStartupLocation.Manual, Left = 330, Top = 30, Width = 660, Height = 680 };
      var g = new WC.Grid(); for (int i = 0; i < 3; i++) g.RowDefinitions.Add(new WC.RowDefinition());
      var b = new WC.Button { Content = "BTN" }; var t = new WC.TextBox { AcceptsReturn = true }; var m = new WC.ComboBox(); m.Items.Add("a"); m.Items.Add("b"); m.SelectedIndex = 0;
      AutomationProperties.SetName(t, "TXT"); AutomationProperties.SetName(m, "CMB"); WC.Grid.SetRow(t, 1); WC.Grid.SetRow(m, 2); g.Children.Add(b); g.Children.Add(t); g.Children.Add(m); f.Content = g;
      Action s = () => f.Title = "M c=" + c + " t=" + Regex.Replace(t.Text, "\\s", "") + " k=" + k + " w=" + w + " s=" + m.SelectedItem;
      b.Click += (o, e) => { c++; s(); }; t.TextChanged += (o, e) => s(); m.SelectionChanged += (o, e) => s(); t.PreviewKeyDown += (o, e) => { if (e.Key == W.Input.Key.Enter) { k++; s(); } }; f.PreviewMouseWheel += (o, e) => { w++; s(); };
      s(); new W.Application().Run(f); return 0; }
    // user: 표준 입력으로 start · stop. stop이면 그 사이에 본 것을 한 줄로
    var u = new F.Form { Text = "USER", StartPosition = F.FormStartPosition.Manual, Left = 0, Top = 0, Width = 310, Height = 400 };
    var box = new F.TextBox { Multiline = true, Dock = F.DockStyle.Fill }; u.Controls.Add(box);
    u.Shown += (o, e) => { var h = u.Handle; new Thread(() => {
      bool run = false; int flips = 0, moves = 0, sent = 0, before = 0; bool front0 = false; string who = ""; PT c0 = new PT(); Thread x = null, y = null; string line;
      Console.WriteLine("ready");
      while ((line = Console.ReadLine()) != null) {
        if (line == "start") {
          SetCursorPos(120, 200); Thread.Sleep(50); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(250);
          if (GetForegroundWindow() != h) { Key(0x1B); Thread.Sleep(50); SetForegroundWindow(h); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(250); }
          front0 = GetForegroundWindow() == h; flips = moves = sent = 0; who = ""; GetCursorPos(out c0); before = (int)u.Invoke(new Func<int>(() => { box.Text = ""; return 0; })); run = true;
          x = new Thread(() => { while (run) { var g = GetForegroundWindow(); if (g != h) { flips++; if (who == "") who = Title(g); } PT c; GetCursorPos(out c); if (c.X != c0.X || c.Y != c0.Y) moves++; Thread.Sleep(3); } });
          y = new Thread(() => { while (run) { Key((ushort)'A'); sent++; Thread.Sleep(30); } }); x.Start(); y.Start(); Console.WriteLine("on");
        } else { run = false; x.Join(); y.Join(); Thread.Sleep(200); string got = (string)u.Invoke(new Func<string>(() => box.Text));
          Console.WriteLine("{\"front0\":" + (front0 ? "true" : "false") + ",\"flips\":" + flips + ",\"moves\":" + moves + ",\"sent\":" + sent + ",\"kept\":" + got.Length + ",\"extra\":\"" + Regex.Replace(got.Replace("a", ""), "[\\s\"\\\\]", "_") + "\",\"who\":\"" + Regex.Replace(who, "[\"\\\\]", "_") + "\"}"); }
      }
      Environment.Exit(0);
    }) { IsBackground = true }.Start(); };
    F.Application.Run(u); return 0;
  }
}
