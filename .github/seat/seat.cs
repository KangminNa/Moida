// 재 보기: 사람의 마우스와 앞 창을 건드리지 않고 다른 창에 누르기 · 쓰기가 되는가 (Windows)
using System; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.IO;
using System.Runtime.InteropServices; using System.Text; using System.Text.RegularExpressions; using System.Threading;
using System.Windows.Automation; using F = System.Windows.Forms; using W = System.Windows; using WC = System.Windows.Controls;
static class Seat {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct PT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct RC { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; public uint p1, p2; }
  [StructLayout(LayoutKind.Sequential)] struct IN { public uint type; public KI ki; }
  [DllImport("user32")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, StringBuilder l, uint f, uint ms, out IntPtr r);
  [DllImport("user32")] static extern bool ScreenToClient(IntPtr h, ref PT p);
  [DllImport("user32")] static extern IntPtr ChildWindowFromPointEx(IntPtr h, PT p, uint f);
  [DllImport("user32")] static extern bool GetWindowRect(IntPtr h, out RC r);
  [DllImport("user32")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int hh, uint f);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool GetCursorPos(out PT p);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern void mouse_event(uint f, int x, int y, int d, IntPtr e);
  [DllImport("user32")] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);

  static string Text(IntPtr h) { var s = new StringBuilder(500); GetWindowTextW(h, s, 500); return s.ToString(); }
  static string Class(IntPtr h) { var s = new StringBuilder(200); GetClassNameW(h, s, 200); return s.ToString(); }
  static IntPtr Find(string start, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { if (IsWindowVisible(h) && (start == null || Text(h).StartsWith(start)) && (cls == null || Class(h) == cls)) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  static IntPtr Wait(string start, string cls) { for (int i = 0; i < 100; i++) { var h = Find(start, cls); if (h != IntPtr.Zero) return h; Thread.Sleep(150); } return IntPtr.Zero; }

  [STAThread] static int Main(string[] a) {
    Console.OutputEncoding = Encoding.UTF8;
    if (a[0] == "user") { var f = new F.Form { Text = "USER n=0 x=", StartPosition = F.FormStartPosition.Manual, Left = 0, Top = 0, Width = 310, Height = 400 };
      var t = new F.TextBox { Multiline = true, Dock = F.DockStyle.Fill }; t.TextChanged += (s, e) => f.Text = "USER n=" + t.Text.Length + " x=" + t.Text.Replace("a", ""); f.Controls.Add(t); F.Application.Run(f); return 0; }
    if (a[0] == "cover") { var f = new F.Form { Text = "COVER", StartPosition = F.FormStartPosition.Manual, Left = 311, Top = 0, Width = 712, Height = 730, TopMost = true, ShowInTaskbar = false }; F.Application.Run(f); return 0; }
    if (a[0] == "forms") { int c = 0, k = 0, w = 0; var f = new F.Form { StartPosition = F.FormStartPosition.Manual, Left = 330, Top = 30, Width = 660, Height = 680 };
      var b = new F.Button { Text = "BTN", Dock = F.DockStyle.Top, Height = 300 }; var t = new F.TextBox { Multiline = true, AccessibleName = "TXT", Dock = F.DockStyle.Fill };
      Action s = () => f.Text = "M c=" + c + " t=" + Regex.Replace(t.Text, "\\s", "") + " k=" + k + " w=" + w;
      b.Click += (o, e) => { c++; s(); }; t.TextChanged += (o, e) => s(); t.KeyDown += (o, e) => { if (e.KeyCode == F.Keys.Enter) { k++; s(); } }; t.MouseWheel += (o, e) => { w++; s(); };
      f.Controls.Add(t); f.Controls.Add(b); s(); F.Application.Run(f); return 0; }
    if (a[0] == "wpf") { int c = 0, k = 0, w = 0; var f = new W.Window { WindowStartupLocation = W.WindowStartupLocation.Manual, Left = 330, Top = 30, Width = 660, Height = 680 };
      var g = new WC.Grid(); g.RowDefinitions.Add(new WC.RowDefinition()); g.RowDefinitions.Add(new WC.RowDefinition());
      var b = new WC.Button { Content = "BTN" }; var t = new WC.TextBox { AcceptsReturn = true }; AutomationProperties.SetName(t, "TXT"); WC.Grid.SetRow(t, 1); g.Children.Add(b); g.Children.Add(t); f.Content = g;
      Action s = () => f.Title = "M c=" + c + " t=" + Regex.Replace(t.Text, "\\s", "") + " k=" + k + " w=" + w;
      b.Click += (o, e) => { c++; s(); }; t.TextChanged += (o, e) => s(); t.PreviewKeyDown += (o, e) => { if (e.Key == W.Input.Key.Enter) { k++; s(); } }; f.PreviewMouseWheel += (o, e) => { w++; s(); };
      s(); new W.Application().Run(f); return 0; }
    return Probe(a[1]);
  }

  static string self = Process.GetCurrentProcess().MainModule.FileName;
  static Process Start(string exe, string args) { return Process.Start(new ProcessStartInfo(exe, args) { UseShellExecute = false }); }
  static void Kill(params string[] names) { foreach (var n in names) foreach (var p in Process.GetProcessesByName(n)) try { p.Kill(); p.WaitForExit(3000); } catch { } }

  static int Probe(string dir) {
    var page = "file:///" + Path.Combine(dir, "page.html").Replace('\\', '/');
    var user = Start(self, "user"); var uh = Wait("USER", null);
    string[] methods = { "post-top", "post-deep", "post-deep-active", "uia" };
    foreach (var target in new[] { "forms", "wpf", "chrome", "edge", "electron", "notepad" })
      foreach (var cover in new[] { false, true })
        foreach (var m in methods) {
          if (target == "notepad" && m == "uia") continue;
          try { One(target, m, cover, dir, page, uh); } catch (Exception e) { Console.WriteLine(target + " | " + m + " | 오류 " + e.GetType().Name + " " + e.Message.Split('\n')[0]); }
        }
    user.Kill(); return 0;
  }

  static void One(string target, string m, bool cover, string dir, string page, IntPtr uh) {
    Process p; string cls = null, start = "M c="; string prof = Path.Combine(Path.GetTempPath(), "seat" + Guid.NewGuid().ToString("N"));
    string flags = " --user-data-dir=\"" + prof + "\" --no-first-run --no-default-browser-check --disable-sync --window-position=330,30 --window-size=660,680 " + page;
    if (target == "chrome") p = Start(@"C:\Program Files\Google\Chrome\Application\chrome.exe", flags);
    else if (target == "edge") p = Start(@"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", flags);
    else if (target == "electron") p = Start(Path.Combine(dir, @"node_modules\electron\dist\electron.exe"), "\"" + Path.Combine(dir, "main.js") + "\"");
    else if (target == "notepad") { p = Start("notepad.exe", ""); cls = "Notepad"; start = null; }
    else p = Start(self, target);
    Process cv = null;
    try {
      var h = Wait(start, cls); if (h == IntPtr.Zero) { Console.WriteLine(target + " | 창이 뜨지 않음"); return; }
      Thread.Sleep(target == "forms" || target == "wpf" ? 500 : 2000);
      // 사람 창을 앞으로: 진짜 누르기
      SetCursorPos(120, 200); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(300);
      // 자리로 옮기기 (앞으로 가져오지 않고)
      SetWindowPos(h, IntPtr.Zero, 345, 40, 650, 670, 0x0010 | 0x0004); Thread.Sleep(300);
      RC r; GetWindowRect(h, out r); bool moved = Math.Abs(r.L - 345) < 12 && GetForegroundWindow() == uh;
      if (cover) { cv = Start(self, "cover"); Wait("COVER", null); Thread.Sleep(800); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(300); }
      int colors = Colors(h, r);
      int before = Count(uh); PT c0; GetCursorPos(out c0); int flips = 0, moves = 0, sent = 0; bool run = true; bool front0 = GetForegroundWindow() == uh;
      var watch = new Thread(() => { while (run) { if (GetForegroundWindow() != uh) flips++; PT c; GetCursorPos(out c); if (c.X != c0.X || c.Y != c0.Y) moves++; Thread.Sleep(3); } });
      var typist = new Thread(() => { while (run) { Key('A'); sent++; Thread.Sleep(45); } });
      watch.Start(); typist.Start();
      if (m == "uia") Uia(h);
      else {
        bool deep = m != "post-top"; int bx = (r.L + r.R) / 2, by = r.T + 260, ty = r.B - 90;
        if (m == "post-deep-active") { PostMessageW(h, 0x0006, (IntPtr)1, IntPtr.Zero); Thread.Sleep(30); }
        if (target != "notepad") Press(h, deep, bx, by);
        Thread.Sleep(300);
        var x = Press(h, deep, bx, ty); if (m == "post-deep-active") PostMessageW(x, 0x0007, IntPtr.Zero, IntPtr.Zero);
        Thread.Sleep(300);
        foreach (char ch in "hi가") { PostMessageW(x, 0x0102, (IntPtr)ch, (IntPtr)1); Thread.Sleep(30); }
        PostMessageW(x, 0x0100, (IntPtr)13, (IntPtr)0x001C0001); PostMessageW(x, 0x0101, (IntPtr)13, unchecked((IntPtr)(int)0xC01C0001)); Thread.Sleep(100);
        PostMessageW(x, 0x020A, (IntPtr)(-120 << 16), (IntPtr)((ty << 16) | (bx & 0xffff)));
      }
      Thread.Sleep(700); run = false; watch.Join(); typist.Join(); Thread.Sleep(400);
      string got = target == "notepad" ? "t=" + EditText(h) : Text(h);
      Console.WriteLine(string.Join(" | ", new[] { target, m, cover ? "가림" : "보임", got, "옮기기 " + (moved ? "됨" : "안됨"), "찍기 색 " + colors, "사람창 앞 " + front0, "앞창 바뀜 " + flips, "마우스 움직임 " + moves, "사람 글자 " + (Count(uh) - before) + "/" + sent, "사람창 " + Text(uh).Split(' ')[2] }));
    } finally {
      if (cv != null) try { cv.Kill(); } catch { }
      try { p.Kill(); } catch { } Kill("chrome", "msedge", "electron", "notepad"); Thread.Sleep(300);
    }
  }
  static int Count(IntPtr uh) { return int.Parse(Regex.Match(Text(uh), "n=(\\d+)").Groups[1].Value); }
  static void Key(char vk) { var i = new IN[2]; i[0].type = 1; i[0].ki.vk = vk; i[1].type = 1; i[1].ki.vk = vk; i[1].ki.flags = 2; SendInput(2, i, Marshal.SizeOf(typeof(IN))); }
  static IntPtr Press(IntPtr top, bool deep, int x, int y) {
    IntPtr h = top; PT p;
    while (deep) { p = new PT { X = x, Y = y }; ScreenToClient(h, ref p); var n = ChildWindowFromPointEx(h, p, 1); if (n == IntPtr.Zero || n == h) break; h = n; }
    p = new PT { X = x, Y = y }; ScreenToClient(h, ref p); var l = (IntPtr)((p.Y << 16) | (p.X & 0xffff));
    PostMessageW(h, 0x0200, IntPtr.Zero, l); Thread.Sleep(30); PostMessageW(h, 0x0201, (IntPtr)1, l); Thread.Sleep(50); PostMessageW(h, 0x0202, IntPtr.Zero, l); return h;
  }
  static string EditText(IntPtr h) { string o = "?"; EnumChildWindows(h, (c, l) => { var k = Class(c); if (k == "Edit" || k.StartsWith("RichEdit")) { var s = new StringBuilder(500); IntPtr r; SendMessageTimeoutW(c, 0x000D, (IntPtr)500, s, 2, 1000, out r); o = Regex.Replace(s.ToString(), "\\s", "") + " (" + k + ")"; return false; } return true; }, IntPtr.Zero); return o; }
  static void Uia(IntPtr h) {
    var root = AutomationElement.FromHandle(h); AutomationElement b = null, t = null;
    for (int i = 0; i < 15 && (b == null || t == null); i++) { b = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, "BTN")); t = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, "TXT")); Thread.Sleep(200); }
    if (b != null) ((InvokePattern)b.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
    object v; if (t != null && t.TryGetCurrentPattern(ValuePattern.Pattern, out v)) ((ValuePattern)v).SetValue("hi가");
  }
  static int Colors(IntPtr h, RC r) {
    using (var bmp = new Bitmap(r.R - r.L, r.B - r.T)) { using (var g = Graphics.FromImage(bmp)) { var dc = g.GetHdc(); PrintWindow(h, dc, 2); g.ReleaseHdc(dc); }
      var set = new HashSet<int>(); for (int y = 60; y < bmp.Height; y += 7) for (int x = 10; x < bmp.Width; x += 7) set.Add(bmp.GetPixel(x, y).ToArgb()); return set.Count; }
  }
}
