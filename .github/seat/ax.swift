// 재 보기: Chrome의 웹 단추에 AXPress가 언제 생기고, 언제 눌리는가 (macOS)
import AppKit
import ApplicationServices

setvbuf(stdout, nil, _IOLBF, 0)
let html = "<!doctype html><title>M c=0 t=</title><button aria-label=BTN style='display:block;width:100%;height:40vh'>BTN</button><textarea aria-label=TXT style='width:100%;height:40vh'></textarea><script>let c=0;const t=document.querySelector('textarea');const s=()=>{document.title='M c='+c+' t='+t.value};document.querySelector('button').onclick=()=>{c++;s()};t.oninput=s</script>"
let page = NSTemporaryDirectory() + "p.html"
try! html.write(toFile: page, atomically: true, encoding: .utf8)
func nap(_ ms: UInt32) { usleep(ms * 1000) }
func attr(_ e: AXUIElement, _ n: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, n as CFString, &v) == .success ? v : nil }
func put(_ e: AXUIElement, _ n: String, _ v: CFTypeRef) -> Int32 { AXUIElementSetAttributeValue(e, n as CFString, v).rawValue }
func acts(_ e: AXUIElement) -> String { var v: CFArray?; let r = AXUIElementCopyActionNames(e, &v); return r == .success ? ((v as? [String]) ?? []).map { $0.replacingOccurrences(of: "AX", with: "") }.joined(separator: ",") : "오류\(r.rawValue)" }
func look(_ e: AXUIElement, _ name: String, _ d: Int = 0) -> AXUIElement? {
  if d > 40 { return nil }
  let web = (attr(e, "AXRole") as? String).map { $0 == "AXButton" || $0 == "AXTextArea" } ?? false
  if web, ["AXTitle", "AXDescription"].contains(where: { attr(e, $0) as? String == name }) { return e }
  for k in (attr(e, "AXChildren") as? [AXUIElement]) ?? [] { if let f = look(k, name, d + 1) { return f } }
  return nil
}
func win(_ pid: pid_t) -> AXUIElement? { ((attr(AXUIElementCreateApplication(pid), "AXWindows") as? [AXUIElement]) ?? []).first { ((attr($0, "AXTitle") as? String) ?? "").hasPrefix("M c=") } }
func title(_ w: AXUIElement) -> String { (attr(w, "AXTitle") as? String) ?? "?" }
func size(_ w: AXUIElement) -> CGSize { var s = CGSize.zero; if let v = attr(w, "AXSize") { AXValueGetValue(v as! AXValue, .cgSize, &s) }; return s }

for how in ["role+enhanced", "role+manual", "role+both", "enhanced만", "role만"] {
  for back in [false, true] {
    let p = Process(); p.executableURL = URL(fileURLWithPath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    let dir = NSTemporaryDirectory() + UUID().uuidString
    p.arguments = ["--user-data-dir=\(dir)", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--use-mock-keychain", "--window-position=330,40", "--window-size=600,560", "file://" + page]
    p.standardError = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; try! p.run()
    var w: AXUIElement?; for _ in 0..<80 { w = win(p.processIdentifier); if w != nil { break }; nap(250) }
    guard let w else { print(how, back, "창 없음"); p.terminate(); continue }
    nap(2000)
    if back { let f = Process(); f.executableURL = URL(fileURLWithPath: "/usr/bin/open"); f.arguments = ["-a", "Finder"]; try! f.run(); f.waitUntilExit(); nap(800) }
    let app = AXUIElementCreateApplication(p.processIdentifier)
    if how.hasPrefix("role") { _ = attr(app, "AXRole") }
    var old: AXUIElement?; let t0 = Date()
    if how.hasPrefix("role") { for _ in 0..<30 { old = look(w, "BTN"); if old != nil { break }; nap(200) } }
    let ms = { Int(Date().timeIntervalSince(t0) * 1000) }
    print("== \(how) 뒤에있음=\(back) | 처음 단추 \(ms())ms \(old.map(acts) ?? "없음")")
    if let o = old { let r = AXUIElementPerformAction(o, "AXPress" as CFString).rawValue; nap(500); print("  바로 누르기 답 \(r) → \(title(w))") }
    if how.contains("enh") || how.contains("both") { print("  enhanced 켬 답 \(put(app, "AXEnhancedUserInterface", kCFBooleanTrue)) 읽으면 \(attr(app, "AXEnhancedUserInterface").map { "\($0)" } ?? "nil")") }
    if how.contains("manual") || how.contains("both") { print("  manual 켬 답 \(put(app, "AXManualAccessibility", kCFBooleanTrue))") }
    var last = ""; let t1 = Date()
    while Date().timeIntervalSince(t1) < 9 {
      let now = "옛 요소[\(old.map(acts) ?? "없음")] 새 요소[\(look(w, "BTN").map(acts) ?? "없음")]"
      if now != last { print("  \(Int(Date().timeIntervalSince(t1) * 1000))ms \(now)"); last = now }
      nap(200)
    }
    let before = title(w)
    if let o = old { let r = AXUIElementPerformAction(o, "AXPress" as CFString).rawValue; nap(500); print("  옛 요소 누르기 답 \(r) \(before) → \(title(w))") }
    if let o = look(w, "BTN") { let r = AXUIElementPerformAction(o, "AXPress" as CFString).rawValue; nap(500); print("  새 요소 누르기 답 \(r) → \(title(w))") }
    if let o = look(w, "TXT") { let r = put(o, "AXValue", "hi가" as CFString); nap(500); print("  값 넣기 답 \(r) → \(title(w))") }
    for off in [false, true] {
      if off { print("  끄기 답 \(put(app, "AXEnhancedUserInterface", kCFBooleanFalse))") }
      var s = CGSize(width: off ? 620 : 540, height: 500); _ = put(w, "AXSize", AXValueCreate(.cgSize, &s)!)
      let a = size(w); nap(1000); print("  크기 바꾸기 끈뒤=\(off) 바로 \(Int(a.width)) 1초 뒤 \(Int(size(w).width)) (바란 것 \(Int(s.width)))")
    }
    p.terminate(); p.waitUntilExit()
  }
}
