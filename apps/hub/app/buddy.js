// 따라다니는 O.D의 화면 (V2). core의 buddy{mood, title, doing, thought, more, chatId}를 그리고,
// 껍데기의 buddy-pose{lean, left, up, fold, hover, aside}로 자세를 바꾼다. 창의 자리는 껍데기가 옮긴다.
// 글은 textContent로만 넣는다 (Moda의 생각 · 화면의 글이 섞인다)
const $ = (id) => document.getElementById(id);
const root = $('buddy');
const say = $('say');
const od = $('od');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const MOODS = ['work', 'hand', 'wait', 'done', 'fail', 'halt'];
const tauri = window.__TAURI__;
let view = null;
let pose = { lean: 0, left: true, up: true, fold: false, hover: false, aside: false };

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const invoke = (name, args) => tauri?.core?.invoke(name, args)?.catch?.(() => {});
const send = (msg) => invoke('hub_send', { line: JSON.stringify(msg) });

function draw() {
  root.hidden = view === null;
  if (view === null) return;
  root.className = [
    view.mood,
    pose.left && 'left',
    pose.up && 'up',
    pose.fold && 'fold',
    pose.hover && 'hover',
    pose.aside && 'aside',
  ]
    .filter(Boolean)
    .join(' ');
  $('title').textContent = view.title;
  $('doing').textContent = view.doing;
  $('thought').textContent = view.thought;
  $('more').hidden = view.more === 0;
  $('more').textContent = `+${view.more}`;
  $('more').title = `다른 세션 ${view.more}개`;
  $('stop').textContent = view.more > 0 ? '모두 멈춤' : '멈춤';
  $('stop').hidden = view.mood === 'done' || view.mood === 'fail' || view.mood === 'halt';
  $('body').setAttribute('transform', `rotate(${Number(pose.lean) || 0} 32 32)`);
  place();
}

/** 말풍선이 마우스를 받을 자리를 껍데기에 알린다. O.D와의 틈까지 넣어 지나가는 사이 닫히지 않게 */
let told = '';
function place() {
  const shown = view !== null && !pose.fold;
  const top = say.offsetTop - (pose.up ? 0 : 16);
  const box = shown
    ? [say.offsetLeft, Math.max(0, top), say.offsetWidth, say.offsetHeight + 16]
    : null;
  const args = { say: box, still: reduced.matches };
  const key = JSON.stringify(args);
  if (key === told) return;
  told = key;
  invoke('buddy_box', args);
}
new ResizeObserver(place).observe(say);
reduced.addEventListener('change', place);

// 둥실둥실: 위아래 6px · 옆으로 3px. 마우스를 올렸거나 끄는 중 · 비킨 중 · 움직임 줄이기면 가만히
let grab = null;
function float(now) {
  requestAnimationFrame(float);
  if (view === null) return;
  const calm = reduced.matches || grab?.moved || pose.aside || pose.hover;
  const y = calm ? 0 : Math.sin(now / 620) * 6;
  const x = calm ? 0 : Math.sin(now / 1100) * 3;
  od.style.transform = `translate(${x}px, ${y}px)`;
  say.style.transform = `translate(${x}px, ${y * 0.6}px)`;
  $('shade').setAttribute('rx', String(19 - y * 0.5));
}
requestAnimationFrame(float);

od.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  od.setPointerCapture(e.pointerId);
  grab = { x: e.screenX, y: e.screenY, moved: false };
});
od.addEventListener('pointermove', (e) => {
  if (!grab || grab.moved || Math.hypot(e.screenX - grab.x, e.screenY - grab.y) < 5) return;
  grab.moved = true;
  invoke('buddy_grab', { on: true });
});
let dragged = false;
const drop = () => {
  dragged = grab?.moved === true;
  grab = null;
  if (dragged) invoke('buddy_grab', { on: false });
};
od.addEventListener('pointerup', drop);
od.addEventListener('pointercancel', drop);
od.addEventListener('click', () => {
  if (!dragged) send({ type: 'console', ...(view?.chatId ? { chatId: view.chatId } : {}) });
  dragged = false;
});
$('stop').addEventListener('click', () => send({ type: 'halt', reason: 'tray' }));
$('hide').addEventListener('click', () => send({ type: 'buddyHide' }));

tauri?.event?.listen('hub', (e) => {
  let msg;
  try {
    msg = JSON.parse(String(e.payload));
  } catch {
    return;
  }
  if (msg?.type !== 'buddy') return;
  view = MOODS.includes(msg.mood)
    ? {
        mood: msg.mood,
        title: text(msg.title, 80),
        doing: text(msg.doing, 200),
        thought: text(msg.thought, 120),
        more: Math.max(0, Number(msg.more) || 0),
        chatId: text(msg.chatId, 40),
      }
    : null;
  draw();
});
tauri?.event?.listen('buddy-pose', (e) => {
  if (e.payload && typeof e.payload === 'object') pose = { ...pose, ...e.payload };
  draw();
});
draw();
send({ type: 'hello' });
