// 뒤에서 되지 않는 앱 흉내 (desk-seat-smoke.test.ts, docs/허브.md 5i-4장). CI의 Windows에서만 컴파일한다.
// WPF는 화면을 스스로 그리고 창 메시지로 온 누르기를 듣지 않는다. 누른 수를 창 제목에 적는다
using System;
using System.Windows;
using System.Windows.Controls;

static class Blind {
  [STAThread] static void Main() {
    var clicks = 0;
    var button = new Button { Content = "BTN", FontSize = 30 };
    var window = new Window { Title = "M c=0 t=", Left = 330, Top = 20, Width = 500, Height = 400, Content = button, ShowActivated = false };
    button.Click += (o, e) => { clicks++; window.Title = "M c=" + clicks + " t="; };
    new Application().Run(window);
  }
}
