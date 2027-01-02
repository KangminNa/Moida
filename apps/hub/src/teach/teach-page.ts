// 사람이 쓰는 페이지에서 누른 것을 듣는 글 (docs/허브.md 8r-2장). 페이지의 코드와 섞이지 않는 자리에서만 돈다.
// 사람이 누른 것만 보고(isTrusted), 어느 것인지는 앱이 미리 붙여 둔 번호로만 알린다. 쓴 글은 알리지 않는다:
// 뒤에 그 글이 든 이름(찾아 나온 줄)을 남기지 않게 길이와 지문만 준다. 비밀번호 칸의 것은 지문도 주지 않는다

/** 이 글이 앱을 부르는 이름과, 페이지 안에서 저를 두는 이름 */
export const SAW = 'moidaSaw';
export const EAR = 'moidaEar';

/** 바뀐 것을 모아 한 번에 알리는 사이 (ms) */
const MOVED_MS = 60;
/** 번호를 붙이기 전에 누른 것을 앱이 물어볼 때까지 쥐고 있는 수 */
const FRESH_MAX = 50;

/** 쓴 글의 지문. 페이지와 앱이 같은 것을 쓴다 */
export function markOf(text: string): number {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h;
}

export const PAGE = `(() => {
  const g = globalThis;
  if (g.${EAR}) return;
  const ids = new Map(), secret = new WeakSet(), wrote = new Set(), fresh = [];
  let known = new WeakSet(), timer = 0, left = 0;
  const say = (k, more) => { try { g.${SAW}(JSON.stringify({ k, ...more })); } catch {} };
  const mark = ${markOf.toString()};
  const hidden = (t) => t.type === 'password' || secret.has(t);
  const keep = () => {
    for (const t of wrote) {
      if (t.type === 'password') secret.add(t);
      if (hidden(t)) continue;
      const v = String(t.value ?? t.textContent ?? '').replace(/\\s+/g, ' ').trim();
      if (v.length > 1) say('kept', { l: v.length, h: mark(v) });
    }
    wrote.clear();
  };
  const at = (e) => {
    const path = e.composedPath().filter((x) => x.nodeType === 1);
    const i = path.findIndex((x) => ids.has(x));
    // 펼친 메뉴의 줄은 저를 연 것 안에 들어 있다: 번호가 있는 것보다 안쪽이면 앱이 글을 읽는다
    const line = path[0]?.closest('button,a,li,[role=menuitem],[role=option]');
    const inside = i > 0 && line && line !== path[i] && path[i].contains(line);
    const n = i < 0 || inside || path.slice(0, i).some((x) => !known.has(x)) ? 0 : ids.get(path[i]);
    if (n) return { n };
    fresh[left % ${FRESH_MAX}] = path[0];
    return { n: 0, f: left++ };
  };
  // 꼭 채워야 하는 칸 (줄을 누르면 그 안의 칸)
  const must = (e) => {
    const t = e.composedPath()[0];
    const el = t?.closest?.('input,select,textarea,[aria-required],[aria-invalid]') ?? t?.closest?.('label')?.control;
    return el && (el.required || el.getAttribute('aria-required') === 'true' || el.getAttribute('aria-invalid') === 'true') ? { r: 1 } : {};
  };
  const on = (type, run) => g.addEventListener(type, (e) => { if (e.isTrusted) run(e); }, true);
  on('pointerdown', (e) => { if (e.button === 0) { keep(); say('down', { ...at(e), ...must(e) }); } });
  on('click', (e) => { if (e.button === 0) say('click', { ...at(e), ...must(e), by: e.pointerId === -1 || e.detail === 0 ? 'key' : 'hand' }); });
  on('dblclick', (e) => say('double', at(e)));
  on('contextmenu', (e) => say('right', at(e)));
  on('dragstart', (e) => say('drag', at(e)));
  on('input', (e) => {
    const t = e.composedPath()[0];
    if (!t || t.nodeType !== 1 || t.tagName === 'SELECT' || ['checkbox', 'radio', 'file'].includes(t.type)) return;
    if (t.type === 'password') secret.add(t);
    if (!wrote.has(t)) say('wrote', { ...at(e), ...must(e) });
    wrote.add(t);
  });
  on('change', (e) => {
    const t = e.composedPath()[0];
    if (t && t.tagName === 'SELECT') say('chose', { ...at(e), ...must(e), i: t.selectedIndex });
    if (t && t.type === 'file') say('file', at(e));
  });
  on('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) { keep(); say('enter', at(e)); } });
  const moved = () => { if (!timer) timer = setTimeout(() => { timer = 0; say('moved'); }, ${MOVED_MS}); };
  const watch = new MutationObserver(moved);
  const start = () => watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'disabled', 'aria-expanded', 'aria-hidden'] });
  start();
  on('load', moved);
  moved();
  g.${EAR} = {
    put(el, n, no) { ids.set(el, n); if (no) secret.add(el); },
    done() { known = new WeakSet([...document.querySelectorAll('*')].filter((x) => x.checkVisibility({ visibilityProperty: true }))); },
    fresh: (f) => fresh[f % ${FRESH_MAX}],
  };
})()`;
