// 재 보기: 사람의 마우스와 앞 앱을 건드리지 않고 다른 앱의 창에 누르기 · 쓰기가 되는가 (macOS)
import AppKit
import ApplicationServices
import Foundation

let args = CommandLine.arguments
setvbuf(stdout, nil, _IOLBF, 0)

final class Area: NSTextView {
  var wheel = 0; var enter = 0; var changed: () -> Void = {}
  override func scrollWheel(with e: NSEvent) { wheel += 1; changed() }
  override func keyDown(with e: NSEvent) { if e.keyCode == 36 { enter += 1; changed() }; super.keyDown(with: e) }
  override func didChangeText() { super.didChangeText(); changed() }
}
final class Own: NSObject, NSApplicationDelegate {
  let user: Bool; var win: NSWindow!; var clicks = 0; let area = Area()
  init(_ user: Bool) { self.user = user }
  @objc func hit() { clicks += 1; title() }
  func title() {
    let t = area.string.replacingOccurrences(of: "\n", with: "")
    win.title = user ? "USER n=\(t.count) x=\(t.replacingOccurrences(of: "a", with: ""))" : "M c=\(clicks) t=\(t) k=\(area.enter) w=\(area.wheel)"
  }
  func applicationDidFinishLaunching(_ n: Notification) {
    let h = NSScreen.main!.frame.height
    let r = user ? NSRect(x: 0, y: h - 440, width: 300, height: 400) : NSRect(x: 330, y: h - 710, width: 600, height: 650)
    win = NSWindow(contentRect: r, styleMask: [.titled, .resizable], backing: .buffered, defer: false)
    let box = NSView(frame: NSRect(origin: .zero, size: r.size)); let half = user ? r.height : r.height / 2
    area.frame = NSRect(x: 0, y: 0, width: r.width, height: half); area.setAccessibilityLabel("TXT"); area.changed = { [weak self] in self?.title() }
    area.isAutomaticSpellingCorrectionEnabled = false; area.isAutomaticTextCompletionEnabled = false
    box.addSubview(area)
    if !user { let b = NSButton(title: "BTN", target: self, action: #selector(hit)); b.bezelStyle = .regularSquare; b.frame = NSRect(x: 0, y: half, width: r.width, height: half); box.addSubview(b) }
    win.contentView = box; title()
    if user { NSApp.activate(ignoringOtherApps: true); win.makeKeyAndOrderFront(nil); win.makeFirstResponder(area) } else { win.orderFrontRegardless() }
  }
}
if args[1] == "user" || args[1] == "appkit" {
  let app = NSApplication.shared; app.setActivationPolicy(.regular); let d = Own(args[1] == "user"); app.delegate = d; app.run(); exit(0)
}

// ---- 재기
let dir = args[2]
func attr(_ e: AXUIElement, _ n: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, n as CFString, &v) == .success ? v : nil }
func windows(_ pid: pid_t) -> [AXUIElement] { (attr(AXUIElementCreateApplication(pid), "AXWindows") as? [AXUIElement]) ?? [] }
func title(_ w: AXUIElement) -> String { (attr(w, "AXTitle") as? String) ?? "" }
func rect(_ w: AXUIElement) -> CGRect {
  var p = CGPoint.zero, s = CGSize.zero
  if let v = attr(w, "AXPosition") { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
  if let v = attr(w, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &s) }
  return CGRect(origin: p, size: s)
}
func number(_ pid: pid_t, _ r: CGRect) -> Int64 {
  let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []
  for w in list where (w[kCGWindowOwnerPID as String] as? pid_t) == pid {
    if let b = w[kCGWindowBounds as String] as? NSDictionary, let c = CGRect(dictionaryRepresentation: b), abs(c.minX - r.minX) < 3, abs(c.width - r.width) < 3, abs(c.height - r.height) < 3 { return Int64(w[kCGWindowNumber as String] as? Int ?? 0) }
  }
  return 0
}
func front() -> pid_t { // NSWorkspace는 런루프 없이 갱신되지 않아 접근성으로 본다
  let sys = AXUIElementCreateSystemWide(); guard let a = attr(sys, "AXFocusedApplication") else { return -1 }
  var p: pid_t = 0; AXUIElementGetPid(a as! AXUIElement, &p); return p
}
func mouse() -> CGPoint { CGEvent(source: nil)!.location }
func nap(_ ms: UInt32) { usleep(ms * 1000) }
@discardableResult func start(_ exe: String, _ a: [String]) -> Process {
  let p = Process(); p.executableURL = URL(fileURLWithPath: exe); p.arguments = a; p.standardError = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; try! p.run(); return p
}
func find(_ pid: @autoclosure () -> pid_t?, _ begins: String) -> (pid_t, AXUIElement)? {
  for _ in 0..<100 { if let p = pid() { for w in windows(p) where title(w).hasPrefix(begins) { return (p, w) } }; nap(200) }
  return nil
}
func pidOf(_ name: String) -> pid_t? {
  let p = Process(); let o = Pipe(); p.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep"); p.arguments = ["-x", name]; p.standardOutput = o; try! p.run()
  let s = String(data: o.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""; p.waitUntilExit()
  return s.split(separator: "\n").first.flatMap { pid_t($0) }
}
// 공개되지 않은 SkyLight 길 (있으면). 제품에 쓸지는 따로 정한다
typealias SLPost = @convention(c) (pid_t, CGEvent) -> Void
let sky: SLPost? = {
  guard let h = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW), let s = dlsym(h, "SLEventPostToPid") else { return nil }
  return unsafeBitCast(s, to: SLPost.self)
}()
func post(_ e: CGEvent, _ pid: pid_t, _ m: String) { if m.hasPrefix("sky") { sky?(pid, e) } else { e.postToPid(pid) } }
func press(_ at: CGPoint, _ pid: pid_t, _ win: Int64, _ m: String) {
  for (i, t) in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp].enumerated() {
    let e = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: at, mouseButton: .left)!
    if m.hasSuffix("-win") { e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: win); e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: win) }
    if i > 0 { e.setIntegerValueField(.mouseEventClickState, value: 1) }
    e.flags = []; post(e, pid, m); nap(50)
  }
}
func type(_ s: String, _ pid: pid_t, _ m: String) {
  for c in s { let u = Array(String(c).utf16); for down in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)!; e.flags = []; e.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u); post(e, pid, m); nap(15) } }
}
func enter(_ pid: pid_t, _ m: String) { for down in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: down)!; e.flags = []; post(e, pid, m); nap(20) } }
func look(_ e: AXUIElement, _ name: String, _ depth: Int = 0) -> AXUIElement? {
  if depth > 40 { return nil }
  let role = attr(e, "AXRole") as? String ?? ""
  if role == "AXButton" || role == "AXTextArea", [attr(e, "AXTitle"), attr(e, "AXDescription")].contains(where: { ($0 as? String) == name }) { return e }
  for k in (attr(e, "AXChildren") as? [AXUIElement]) ?? [] { if let f = look(k, name, depth + 1) { return f } }
  return nil
}
func count(_ w: AXUIElement) -> Int { Int(title(w).split(separator: " ")[1].dropFirst(2)) ?? -1 }

print("손쉬운 사용 \(AXIsProcessTrusted()) · 화면 \(CGDisplayBounds(CGMainDisplayID())) · sky \(sky != nil) · \(ProcessInfo.processInfo.operatingSystemVersionString)")
let me = URL(fileURLWithPath: args[0]).path
let up = start(me, ["user"])
guard let (userPid, userWin) = find(up.processIdentifier, "USER") else { print("사람 창이 뜨지 않음"); exit(1) }
let page = "file://" + dir + "/page.html"

for target in ["appkit", "chrome", "electron", "safari", "textedit"] {
  for cover in [false, true] {
    for m in ["pid", "pid-win", "sky-win", "ax"] {
      if target == "textedit" && m == "ax" { continue }
      let tmp = NSTemporaryDirectory() + "seat" + UUID().uuidString; var p: Process? = nil; var kill: [String] = []
      let flags = ["--user-data-dir=" + tmp, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--use-mock-keychain", "--window-position=330,40", "--window-size=600,650", page]
      var pid: () -> pid_t? = { nil }; var begins = "M c="
      switch target {
      case "chrome": p = start("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", flags); pid = { p!.processIdentifier }
      case "electron": p = start(dir + "/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", [dir + "/main.js"]); pid = { p!.processIdentifier }
      case "safari": start("/usr/bin/open", ["-g", "-a", "Safari", dir + "/page.html"]); kill = ["Safari"]; pid = { pidOf("Safari") }
      case "textedit": let f = tmp + ".txt"; try! "".write(toFile: f, atomically: true, encoding: .utf8); start("/usr/bin/open", ["-g", "-a", "TextEdit", f]); kill = ["TextEdit"]; pid = { pidOf("TextEdit") }; begins = "seat"
      default: p = start(me, ["appkit"]); pid = { p!.processIdentifier }
      }
      defer { p?.terminate(); for k in kill { start("/usr/bin/pkill", ["-9", "-x", k]).waitUntilExit() }; nap(700) }
      guard let (tp, w) = find(pid(), begins) else { print("\(target) | \(m) | 창이 뜨지 않음"); continue }
      nap(target == "appkit" ? 500 : 2000)
      // 사람 창을 앞으로: 진짜 누르기
      let ur = rect(userWin); let up = CGPoint(x: ur.minX + 100, y: ur.minY + 200)
      for t in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: up, mouseButton: .left)!.post(tap: .cghidEventTap); nap(40) }
      nap(500)
      var to = CGPoint(x: 345, y: 50); var size = CGSize(width: 600, height: 640)
      AXUIElementSetAttributeValue(w, "AXPosition" as CFString, AXValueCreate(.cgPoint, &to)!); AXUIElementSetAttributeValue(w, "AXSize" as CFString, AXValueCreate(.cgSize, &size)!); nap(500)
      let r = rect(w); let moved = abs(r.minX - 345) < 4 && front() == userPid
      if cover { // 사람 창을 크게 펴서 덮는다
        var o = CGPoint(x: 0, y: 30); var s = CGSize(width: 1000, height: 700); AXUIElementSetAttributeValue(userWin, "AXPosition" as CFString, AXValueCreate(.cgPoint, &o)!); AXUIElementSetAttributeValue(userWin, "AXSize" as CFString, AXValueCreate(.cgSize, &s)!); nap(500)
      }
      let win = number(tp, r); let at0 = mouse(); let n0 = count(userWin); let ok0 = front() == userPid
      var run = true; var sent = 0, flips = 0, moves = 0; let g = DispatchGroup()
      DispatchQueue.global().async(group: g) { while run { for d in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: d)!; e.flags = []; e.post(tap: .cghidEventTap); nap(10) }; sent += 1; nap(40) } }
      DispatchQueue.global().async(group: g) { while run { if front() != userPid { flips += 1 }; let q = mouse(); if abs(q.x - at0.x) > 1 || abs(q.y - at0.y) > 1 { moves += 1 }; nap(4) } }
      if m == "ax" {
        let a = AXUIElementCreateApplication(tp); AXUIElementSetAttributeValue(a, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue); AXUIElementSetAttributeValue(a, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        for _ in 0..<15 { if look(w, "BTN") != nil { break }; nap(200) }
        if let b = look(w, "BTN") { AXUIElementPerformAction(b, "AXPress" as CFString) }
        if let t = look(w, "TXT") { AXUIElementSetAttributeValue(t, "AXValue" as CFString, "hi가" as CFString) }
      } else {
        if target != "textedit" { press(CGPoint(x: r.midX, y: r.minY + 230), tp, win, m); nap(300) }
        let q = CGPoint(x: r.midX, y: r.maxY - 90); press(q, tp, win, m); nap(300)
        type("hi가", tp, m); nap(150); enter(tp, m); nap(100)
        let e = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: -2, wheel2: 0, wheel3: 0)!; e.location = q
        if m.hasSuffix("-win") { e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: win); e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: win) }
        post(e, tp, m)
      }
      nap(700); run = false; g.wait(); nap(500)
      var got = title(w)
      if target == "textedit" { func ta(_ e: AXUIElement) -> AXUIElement? { if attr(e, "AXRole") as? String == "AXTextArea" { return e }; for k in (attr(e, "AXChildren") as? [AXUIElement]) ?? [] { if let f = ta(k) { return f } }; return nil }
        got = "t=" + ((ta(w).flatMap { attr($0, "AXValue") } as? String) ?? "?").replacingOccurrences(of: "\n", with: "⏎") }
      print([target, m, cover ? "가림" : "보임", got, "옮기기 " + (moved ? "됨" : "안됨"), "창번호 \(win)", "사람창 앞 \(ok0)", "앞창 바뀜 \(flips)", "마우스 움직임 \(moves)", "사람 글자 \(count(userWin) - n0)/\(sent)", "사람창 " + String(title(userWin).split(separator: " ").last ?? "")].joined(separator: " | "))
      var o = CGPoint(x: 0, y: 40); var s = CGSize(width: 300, height: 430); AXUIElementSetAttributeValue(userWin, "AXSize" as CFString, AXValueCreate(.cgSize, &s)!); AXUIElementSetAttributeValue(userWin, "AXPosition" as CFString, AXValueCreate(.cgPoint, &o)!)
    }
  }
}
up.terminate()
