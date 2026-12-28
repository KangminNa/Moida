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
  let pick = NSPopUpButton(frame: .zero, pullsDown: false)
  let log = NSTextView.scrollableTextView()
  var said = 0

  init(_ user: Bool) { self.user = user }

  @objc func hit() {
    clicks += 1
    show()
  }

  @objc func show() {
    let text = area.string.replacingOccurrences(of: "\n", with: "")
    let picked = pick.indexOfSelectedItem > 0 ? " s=\(pick.titleOfSelectedItem!)" : ""
    let down = log.contentView.bounds.minY > 1 ? " y=1" : ""
    window.title = user ? "USER" : "M c=\(clicks) t=\(text)\(picked)\(said > 0 ? " d=\(said)" : "")\(down)"
  }

  @objc func ask() {
    let a = NSAlert()
    a.messageText = "ASK"
    a.addButton(withTitle: "YES")
    a.beginSheetModal(for: window) { _ in
      self.said += 1
      self.show()
    }
  }

  func applicationDidFinishLaunching(_ n: Notification) {
    let h = NSScreen.main!.frame.height
    let r = NSRect(x: user ? 0 : 330, y: h - 540, width: user ? 300 : 460, height: 460)
    window = NSWindow(
      contentRect: r, styleMask: [.titled, .resizable, .miniaturizable], backing: .buffered, defer: false)
    let box = NSView(frame: NSRect(origin: .zero, size: r.size))
    // 같은 높이의 다섯 줄, 위에서부터 BTN · SEL · ASK · TXT · LOG (desk-seat-smoke.test.ts의 ROWS)
    let h5 = r.height / 5
    let row = { (i: CGFloat) in NSRect(x: 0, y: h5 * (4 - i), width: r.width, height: h5) }
    area.frame = user ? NSRect(origin: .zero, size: r.size) : row(3)
    area.setAccessibilityLabel("TXT")
    // 글이 없을 때 한 줄로 줄어들지 않게
    area.isVerticallyResizable = user
    area.isAutomaticSpellingCorrectionEnabled = false
    area.isAutomaticTextCompletionEnabled = false
    area.changed = { [weak self] in self?.show() }
    box.addSubview(area)
    if !user {
      let b = NSButton(title: "BTN", target: self, action: #selector(hit))
      b.bezelStyle = .regularSquare
      b.frame = row(0)
      pick.addItems(withTitles: ["one", "two", "three"])
      pick.setAccessibilityLabel("SEL")
      pick.target = self
      pick.action = #selector(show)
      pick.frame = row(1)
      let q = NSButton(title: "ASK", target: self, action: #selector(ask))
      q.bezelStyle = .regularSquare
      q.frame = row(2)
      (log.documentView as! NSTextView).string = (0..<200).map { "line \($0)" }.joined(separator: "\n")
      (log.documentView as! NSTextView).isEditable = false
      log.frame = row(4)
      log.contentView.postsBoundsChangedNotifications = true
      NotificationCenter.default.addObserver(
        self, selector: #selector(show), name: NSView.boundsDidChangeNotification, object: log.contentView)
      for v in [b, pick, q, log] {
        v.autoresizingMask = [.width, .height, .minYMargin, .maxYMargin]
        box.addSubview(v)
      }
      area.autoresizingMask = [.width, .height, .minYMargin, .maxYMargin]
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

  /** 그 프로세스의 보이는 창들 [x, y, w, h] */
  func windows(_ pid: Int) -> String {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    let mine = all.filter { ($0[kCGWindowOwnerPID as String] as? Int) == pid }.compactMap { w -> String? in
      guard let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b)
      else { return nil }
      return "[\(Int(r.minX)),\(Int(r.minY)),\(Int(r.width)),\(Int(r.height))]"
    }
    return "[\(mine.joined(separator: ","))]"
  }

  func listen() {
    let me = getpid()
    var run = false
    var flips = 0, moves = 0, sent = 0, began = false
    let group = DispatchGroup()
    print("ready")
    while let line = readLine() {
      if line.hasPrefix("windows ") {
        print(windows(Int(line.dropFirst(8)) ?? 0))
      } else if line == "start" {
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
