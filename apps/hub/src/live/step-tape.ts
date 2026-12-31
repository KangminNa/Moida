// 페이지에서 한 것을 적어 두고 그대로 다시 하기 (docs/허브.md 5d-10장). 사람이 눌렀든 Moda가 눌렀든 같은 곳에서 적는다:
// 페이지의 코드와 섞이지 않는 자리에서 누름 · 글 · 고름 · 키를 듣고 바인딩으로 알린다. 비밀 칸의 글은 읽지 않는다 (원칙 8)

/** 무엇에 했는지: 자리(css)와 보이는 이름. 코드가 바뀌어 자리가 달라져도 이름으로 다시 찾는다 */
interface Spot {
  readonly css: string | null;
  readonly tag: string;
  readonly name: string;
}

export type Step =
  | ({ readonly kind: 'press' } & Spot)
  | ({ readonly kind: 'fill'; readonly text: string } & Spot)
  /** 비밀 칸에 썼다. 글은 없다 */
  | ({ readonly kind: 'secret' } & Spot)
  | ({ readonly kind: 'set'; readonly text: string } & Spot)
  | { readonly kind: 'key'; readonly key: string };

export const TAPE_WORLD = 'moida-live';
export const TAPE_CALL = 'moidaStep';

const STEPS_MAX = 40;
const TEXT_MAX = 2000;

/** 페이지 안에서 함께 쓰는 것: 이름 읽기 · 자리 적기 */
const SHARED = `
  const nameOf = (el) => {
    const label = el.labels && el.labels[0];
    const own = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(button|submit|reset)$/.test(el.type) ? '' : el.innerText || el.value || '';
    const said = (label && label.innerText) || el.getAttribute('aria-label') || own || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('name') || '';
    return String(said).replace(/\\s+/g, ' ').trim().slice(0, 60);
  };
  const cssOf = (el) => {
    if (el.getRootNode() !== document) return null;
    const parts = [];
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      if (at.id && document.querySelectorAll('#' + CSS.escape(at.id)).length === 1) { parts.unshift('#' + CSS.escape(at.id)); break; }
      const same = [...(at.parentElement ? at.parentElement.children : [at])].filter((x) => x.tagName === at.tagName);
      parts.unshift(at.tagName.toLowerCase() + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(at) + 1) + ')' : ''));
    }
    return parts.join(' > ');
  };`;

/** 새 문서마다 넣는 듣는 코드 */
export const TAPE_CODE = `(() => {
  if (window !== window.top || window.moidaTape) return;
  window.moidaTape = true;
  ${SHARED}
  const PRESS = 'button,a[href],summary,label,select,input,textarea,[contenteditable=""],[contenteditable="true"],[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=radio],[role=switch]';
  const SECRET = /비밀번호|암호|인증 ?번호|카드 ?번호|password|passwd|cvc|cvv|otp/i;
  const secret = (el) => el.type === 'password' || /password|one-time-code|^cc-/.test(el.autocomplete || '') || SECRET.test(nameOf(el));
  const typed = (el) => el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|file|image|range|color|date|time|month|week|datetime-local|hidden)$/.test(el.type));
  const tell = (step) => { try { ${TAPE_CALL}(JSON.stringify(step)); } catch {} };
  const spot = (el) => ({ css: cssOf(el), tag: el.tagName, name: nameOf(el) });
  const target = (e) => { const t = e.composedPath()[0]; return t instanceof Element ? t : t && t.parentElement; };
  document.addEventListener('click', (e) => {
    const t = target(e);
    if (!t || !e.isTrusted || e.detail === 0) return;
    const el = t.closest(PRESS) || t;
    if (typed(el) || el.tagName === 'SELECT') return;
    tell({ kind: 'press', ...spot(el) });
  }, true);
  document.addEventListener('input', (e) => {
    const t = target(e);
    const el = t && (t.isContentEditable ? t.closest('[contenteditable=""],[contenteditable="true"]') || t : t);
    if (!el || !e.isTrusted || !typed(el)) return;
    if (secret(el)) tell({ kind: 'secret', ...spot(el) });
    else tell({ kind: 'fill', ...spot(el), text: el.isContentEditable ? el.innerText : el.value });
  }, true);
  document.addEventListener('change', (e) => {
    const el = target(e);
    if (el && (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && /^(range|color|date|time|month|week|datetime-local)$/.test(el.type))))
      tell({ kind: 'set', ...spot(el), text: el.value });
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.isComposing || e.repeat) return;
    const el = target(e);
    if (/^(Enter|Escape|Tab|Arrow(Up|Down|Left|Right))$/.test(e.key) || (e.key === ' ' && el && !typed(el)))
      tell({ kind: 'key', key: e.key });
  }, true);
})()`;

/** 적어 둔 것을 지금 페이지에서 찾아 누를 점을 돌려준다. 하나로 정해지지 않으면 null */
export const TAPE_FIND = `(step) => {
  ${SHARED}
  const at = step.css && document.querySelector(step.css);
  const same = (el) => el && el.tagName === step.tag && nameOf(el) === step.name;
  let el = same(at) ? at : null;
  if (!el && step.name) {
    const all = [...document.querySelectorAll(step.tag)].filter((x) => same(x) && x.getClientRects().length > 0);
    if (all.length === 1) el = all[0];
  }
  // 칸은 이름이 바뀌어도 같은 자리의 같은 종류면 그것이다. 단추는 다른 것을 누를 수 있어 하지 않는다
  if (!el && step.kind !== 'press' && at && at.tagName === step.tag) el = at;
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  if (step.kind === 'set') {
    el.value = step.text;
    for (const name of ['input', 'change']) el.dispatchEvent(new Event(name, { bubbles: true }));
    return { x: 0, y: 0, set: el.value === step.text };
  }
  const box = el.getBoundingClientRect();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const top = document.elementFromPoint(x, y);
  if (!top || !(el.contains(top) || top.contains(el) || (el.labels && [...el.labels].some((l) => l.contains(top))))) return null;
  return { x, y, set: false };
}`;

/** 연 뒤로 한 것들. 같은 칸에 이어 쓴 글은 마지막 것만 남긴다 */
export class StepTape {
  private steps: Step[] = [];
  /** 이 주소를 연 뒤부터 */
  path = '/';
  long = false;

  start(path: string): void {
    this.path = path;
    this.steps = [];
    this.long = false;
  }

  get list(): readonly Step[] {
    return this.steps;
  }

  take(payload: string): void {
    const step = StepTape.read(payload);
    if (!step) return;
    const last = this.steps.at(-1);
    const typing = (s: Step | undefined) => s?.kind === 'fill' || s?.kind === 'secret';
    if (last && typing(last) && typing(step) && 'css' in last && 'css' in step)
      if (last.css === step.css && last.tag === step.tag) this.steps.pop();
    if (this.steps.length >= STEPS_MAX) this.long = true;
    else this.steps.push(step);
  }

  /** 페이지가 보낸 글이라 모양을 본다 */
  private static read(payload: string): Step | null {
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      return null;
    }
    if (typeof raw !== 'object' || raw === null) return null;
    const word = (key: string, max: number) =>
      typeof raw[key] === 'string' ? (raw[key] as string).slice(0, max) : '';
    if (raw.kind === 'key') return { kind: 'key', key: word('key', 12) };
    const tag = word('tag', 40);
    if (!/^[A-Za-z][\w-]*$/.test(tag)) return null;
    const spot = { css: word('css', 600) || null, tag, name: word('name', 60) };
    if (raw.kind === 'press' || raw.kind === 'secret') return { kind: raw.kind, ...spot };
    if (raw.kind === 'fill' || raw.kind === 'set')
      return { kind: raw.kind, ...spot, text: word('text', TEXT_MAX) };
    return null;
  }
}
