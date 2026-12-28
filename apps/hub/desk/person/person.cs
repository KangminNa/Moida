// 사람 흉내 (desk-seat-smoke.test.ts, docs/허브.md 5i-2장). CI의 Windows에서만 컴파일한다.
//   user   : 자기 창에 쉬지 않고 a를 치며 앞 창 · 마우스가 바뀌는지 본다. 표준 입력 start · stop, stop이면 본 것을 한 줄로
//   target : Moda가 일할 창. 누른 수 · 글을 창 제목에 적는다
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

static class Person {
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct Key { public ushort Vk, Scan; public uint Flags, Time; public IntPtr Extra; public uint Pad1, Pad2; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint Type; public Key Ki; }
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct Box { public int L, T, R, B; }
  delegate bool OnWindow(IntPtr h, IntPtr at);
  [DllImport("user32")] static extern bool EnumWindows(OnWindow f, IntPtr at);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern bool GetWindowRect(IntPtr h, out Box r);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32")] static extern bool GetCursorPos(out Point p);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern void mouse_event(uint f, int x, int y, int d, IntPtr e);
  [DllImport("user32")] static extern uint SendInput(uint n, Input[] i, int size);

  static void Press(ushort vk) {
    var i = new Input[2];
    i[0].Type = 1; i[0].Ki.Vk = vk;
    i[1].Type = 1; i[1].Ki.Vk = vk; i[1].Ki.Flags = 2;
    SendInput(2, i, Marshal.SizeOf(typeof(Input)));
  }

  /** 그 프로세스의 보이는 창들 [x, y, w, h] */
  static string Windows(uint pid) {
    var all = new System.Collections.Generic.List<string>();
    EnumWindows((h, at) => {
      uint own; Box r; GetWindowThreadProcessId(h, out own);
      if (own == pid && IsWindowVisible(h) && GetWindowRect(h, out r)) all.Add("[" + r.L + "," + r.T + "," + (r.R - r.L) + "," + (r.B - r.T) + "]");
      return true;
    }, IntPtr.Zero);
    return "[" + string.Join(",", all.ToArray()) + "]";
  }

  static void Click() {
    mouse_event(2, 0, 0, 0, IntPtr.Zero);
    mouse_event(4, 0, 0, 0, IntPtr.Zero);
    Thread.Sleep(250);
  }

  static Form Window(string title, int left, int width) {
    return new Form { Text = title, StartPosition = FormStartPosition.Manual, Left = left, Top = 20, Width = width, Height = 500 };
  }

  /** 제목이 있는 묻는 창 */
  sealed class Ask : Form {
    public Ask() {
      Text = "묻는 창"; ClientSize = new System.Drawing.Size(260, 120); StartPosition = FormStartPosition.CenterParent;
      FormBorderStyle = FormBorderStyle.FixedDialog; MinimizeBox = MaximizeBox = false;
      Controls.Add(new Button { Text = "YES", DialogResult = DialogResult.OK, Left = 70, Top = 40, Width = 120, Height = 50 });
    }
  }

  static void Target() {
    var clicks = 0;
    var form = Window("M", 330, 500);
    var button = new Button { Text = "BTN", Dock = DockStyle.Top, Height = 200 };
    var box = new TextBox { Multiline = true, AccessibleName = "TXT" };
    var pick = new ComboBox { AccessibleName = "SEL", DropDownStyle = ComboBoxStyle.DropDownList };
    pick.Items.AddRange(new object[] { "one", "two", "three" });
    pick.SelectedIndex = 0;
    var ask = new Button { Text = "ASK" };
    var log = new ListBox { AccessibleName = "LOG" };
    for (var i = 0; i < 200; i++) log.Items.Add("line " + i);
    var said = 0; var down = 0;
    Action show = () => form.Text = "M c=" + clicks + " t=" + Regex.Replace(box.Text, "\\s", "")
      + (pick.SelectedIndex > 0 ? " s=" + pick.Text : "") + (said > 0 ? " d=" + said : "") + (down > 0 ? " y=1" : "");
    button.Click += (o, e) => { clicks++; show(); };
    ask.Click += (o, e) => { if (new Ask().ShowDialog(form) == DialogResult.OK) { said++; show(); } };
    box.TextChanged += (o, e) => show();
    pick.SelectedIndexChanged += (o, e) => show();
    new System.Windows.Forms.Timer { Interval = 100, Enabled = true }.Tick += (o, e) => { if (log.TopIndex > down) { down = log.TopIndex; show(); } };
    // 같은 높이의 다섯 줄 (desk-seat-smoke.test.ts의 ROWS)
    var rows = new Control[] { button, pick, ask, box, log };
    Action lay = () => { var h = form.ClientSize.Height / rows.Length;
      for (var i = 0; i < rows.Length; i++) rows[i].SetBounds(0, h * i, form.ClientSize.Width, h); };
    pick.DrawMode = DrawMode.Normal;
    pick.Font = new System.Drawing.Font("Segoe UI", 20);
    form.Controls.AddRange(rows);
    form.Resize += (o, e) => lay();
    lay();
    show();
    Application.Run(form);
  }

  static void User() {
    var form = Window("USER", 0, 310);
    var box = new TextBox { Multiline = true, Dock = DockStyle.Fill };
    form.Controls.Add(box);
    form.Shown += (o, e) => { var h = form.Handle; new Thread(() => Listen(form, box, h)) { IsBackground = true }.Start(); };
    Application.Run(form);
  }

  static void Listen(Form form, TextBox box, IntPtr h) {
    var run = false; int flips = 0, moves = 0, sent = 0; var front = false; var at = new Point();
    Thread watch = null, type = null; string line;
    Console.WriteLine("ready");
    while ((line = Console.ReadLine()) != null) {
      if (line.StartsWith("windows ")) {
        Console.WriteLine(Windows(uint.Parse(line.Substring(8))));
      } else if (line == "start") {
        SetCursorPos(120, 200); Thread.Sleep(50); Click();
        // 창이 바뀌는 데 시간이 걸린다: 앞에 올 때까지 기다린 뒤 치기 시작한다 (그 뒤에 바뀐 것은 flips가 센다)
        for (var i = 0; i < 10 && GetForegroundWindow() != h; i++) {
          if (i % 3 == 0) { Press(0x1B); SetForegroundWindow(h); Click(); } else Thread.Sleep(200);
        }
        front = GetForegroundWindow() == h; flips = moves = sent = 0; GetCursorPos(out at);
        form.Invoke(new Action(() => box.Text = "")); run = true;
        watch = new Thread(() => { while (run) {
          if (GetForegroundWindow() != h) flips++;
          Point p; GetCursorPos(out p); if (p.X != at.X || p.Y != at.Y) moves++;
          Thread.Sleep(3); } });
        type = new Thread(() => { while (run) { Press((ushort)'A'); sent++; Thread.Sleep(30); } });
        watch.Start(); type.Start(); Console.WriteLine("on");
      } else {
        run = false; watch.Join(); type.Join(); Thread.Sleep(300);
        var got = (string)form.Invoke(new Func<string>(() => box.Text));
        Console.WriteLine("{\"front\":" + (front ? "true" : "false") + ",\"flips\":" + flips + ",\"moves\":" + moves
          + ",\"sent\":" + sent + ",\"kept\":" + got.Length + ",\"extra\":" + got.Replace("a", "").Length + "}");
      }
    }
    Environment.Exit(0);
  }

  [STAThread] static void Main(string[] args) {
    Console.OutputEncoding = new UTF8Encoding(false);
    if (args[0] == "target") Target(); else User();
  }
}
