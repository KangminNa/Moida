// 사람 흉내 (desk-seat-smoke.test.ts, docs/허브.md 5i-2장). CI의 macOS에서만 컴파일한다. 하는 일은 person.cs와 같다
import AppKit
import ApplicationServices

final class Area: NSTextView {
  var changed: () -> Void = {}
  override func didChangeText() {
    super.didChangeText()
    changed()
  }
}

final class Own: NSObject, NSApplicationDelegate {
  let user: Bool
  var window: NSWindow!
  var clicks = 0
  let area = Area()

  init(_ user: Bool) { self.user = user }

  @objc func hit() {
    clicks += 1
    show()
  }

  func show() {
    let text = area.string.replacingOccurrences(of: "\n", with: "")
    window.title = user ? "USER" : "M c=\(clicks) t=\(text)"
  }

  func applicationDidFinishLaunching(_ n: Notification) {
    let h = NSScreen.main!.frame.height
    let r = NSRect(x: user ? 0 : 330, y: h - 540, width: user ? 300 : 460, height: 460)
    window = NSWindow(
      contentRect: r, styleMask: [.titled, .resizable, .miniaturizable], backing: .buffered, defer: false)
    let box = NSView(frame: NSRect(origin: .zero, size: r.size))
    let half = user ? r.height : r.height / 2
    area.frame = NSRect(x: 0, y: 0, width: r.width, height: half)
    area.setAccessibilityLabel("TXT")
    area.isAutomaticSpellingCorrectionEnabled = false
    area.isAutomaticTextCompletionEnabled = false
    area.changed = { [weak self] in self?.show() }
    box.addSubview(area)
    if !user {
      let b = NSButton(title: "BTN", target: self, action: #selector(hit))
      b.bezelStyle = .regularSquare
      b.frame = NSRect(x: 0, y: half, width: r.width, height: half)
      box.addSubview(b)
    }
    window.contentView = box
    show()
    if user {
      NSApp.activate(ignoringOtherApps: true)
      window.makeKeyAndOrderFront(nil)
      window.makeFirstResponder(area)
      DispatchQueue.global().async { self.listen() }
    } else {
      window.orderFrontRegardless()
    }
  }

  // NSWorkspace는 이 스레드에서 늦게 바뀌어 접근성으로 본다
  func front() -> pid_t {
    var v: CFTypeRef?
    let sys = AXUIElementCreateSystemWide()
    guard AXUIElementCopyAttributeValue(sys, "AXFocusedApplication" as CFString, &v) == .success, let v
    else { return -1 }
    var p: pid_t = 0
    AXUIElementGetPid(v as! AXUIElement, &p)
    return p
  }

  func listen() {
    let me = getpid()
    var run = false
    var flips = 0, moves = 0, sent = 0, began = false
    let group = DispatchGroup()
    print("ready")
    while let line = readLine() {
      if line == "start" {
        let r = DispatchQueue.main.sync { () -> NSRect in area.string = ""; return window.frame }
        let h = CGDisplayBounds(CGMainDisplayID()).height
        let at = CGPoint(x: r.minX + 100, y: h - r.maxY + 200)
        for t in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
          CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: at, mouseButton: .left)!
            .post(tap: .cghidEventTap)
          usleep(40_000)
        }
        usleep(500_000)
        began = front() == me
        flips = 0
        moves = 0
        sent = 0
        run = true
        let was = CGEvent(source: nil)!.location
        DispatchQueue.global().async(group: group) {
          while run {
            for down in [true, false] {
              let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)!
              e.flags = []
              e.post(tap: .cghidEventTap)
              usleep(10_000)
            }
            sent += 1
            usleep(30_000)
          }
        }
        DispatchQueue.global().async(group: group) {
          while run {
            if self.front() != me { flips += 1 }
            let now = CGEvent(source: nil)!.location
            if abs(now.x - was.x) > 1 || abs(now.y - was.y) > 1 { moves += 1 }
            usleep(4_000)
          }
        }
        print("on")
      } else {
        run = false
        group.wait()
        usleep(500_000)
        let got = DispatchQueue.main.sync { area.string }
        let extra = got.filter { $0 != "a" }.count
        print(
          "{\"front\":\(began),\"flips\":\(flips),\"moves\":\(moves),\"sent\":\(sent),\"kept\":\(got.count),\"extra\":\(extra)}"
        )
      }
    }
    exit(0)
  }
}

setvbuf(stdout, nil, _IOLBF, 0)
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let own = Own(CommandLine.arguments[1] == "user")
app.delegate = own
app.run()
