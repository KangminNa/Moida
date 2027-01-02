// 따라다니는 O.D의 화면 (V2). core의 buddy{mood, title, doing, thought, more, moda, outside, chatId}를 그리고,
// 껍데기의 buddy-pose{lean, left, up, fold, hover, aside, chat, bar, tall}로 자세를 바꾼다. 창의 자리는 껍데기가 옮긴다.
// 누르면 대화창이 열린다 (5p-2, buddy-chat.js). 열렸는지는 껍데기가 정하고 여기서는 pose.chat을 그대로 그린다.
// 글은 textContent로만 넣는다 (Moda의 생각 · 화면의 글이 섞인다)
const root = $('buddy');
const say = $('say');
const chat = $('chat');
const od = $('od');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const MOODS = ['idle', 'work', 'hand', 'wait', 'done', 'fail', 'halt'];
let view = null;
/** 사람이 한 번 보여 주는 중 (docs/허브.md 8r-2장): core의 teach.now */
let lesson = null;
/** 이어서 하시는 것을 본 줄들 · 방금 배운 일의 id (8r-3장) */
let beside = { lines: [], id: null };
/** 그때의 단추 [글, teach의 do] */
const BESIDE = {
  stuck: [
    ['다 했어요', 'done'],
    ['그만두기', 'quit'],
  ],
  look: [null, ['그만두기', 'quit']],
  learned: [
    ['알겠어요', 'ok'],
    ['되돌리기', 'undo'],
  ],
  note: [['알겠어요', 'ok'], null],
};
const SEEN = 6;
let pose = {
  lean: 0,
  left: true,
  up: true,
  fold: false,
  hover: false,
  aside: false,
  chat: false,
  bar: false,
  tall: 0,
};

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function draw() {
  // 숨은 때 단축키로 연 대화창은 쉬는 모습으로
  const now = view ?? (pose.chat || pose.bar ? { mood: 'idle' } : null);
  root.hidden = now === null;
  drawChat(view, pose);
  if (now === null) return;
  root.className = [
    now.mood,
    pose.left && 'left',
    pose.up && 'up',
    pose.fold && 'fold',
    pose.hover && 'hover',
    pose.aside && 'aside',
    (pose.chat || pose.bar) && 'chat',
    pose.bar && 'bar',
    (lesson || now.after) && 'learn',
  ]
    .filter(Boolean)
    .join(' ');
  drawLesson();
  const more = now.more ?? 0;
  $('title').textContent = now.title ?? '';
  $('doing').textContent = now.doing || (now.mood === 'idle' ? '눌러서 말하기' : '');
  $('thought').textContent = now.thought ?? '';
  $('more').hidden = more === 0;
  $('more').textContent = `+${more}`;
  $('more').title = `다른 세션 ${more}개`;
  $('see').hidden = !now.chatId;
  // 멈춤은 Moda의 일에만 듣는다: 사람이 직접 연 세션은 그 터미널에서 멈춘다
  $('stop').textContent = now.moda > 1 ? '모두 멈춤' : '멈춤';
  $('stop').hidden = now.outside || ['idle', 'done', 'fail', 'halt'].includes(now.mood);
  od.setAttribute('aria-expanded', pose.chat || pose.bar ? 'true' : 'false');
  // 끝낸 뒤 보고 있을 때는 자는 얼굴이 아니다
  pixel(pose.bar || now.after === 'look' ? 'bar' : now.mood);
  $('body').setAttribute('transform', `rotate(${Number(pose.lean) || 0} 16 16)`);
  place();
  wake();
}

/** 보여 주는 동안: 본 것을 한 줄씩, 끝내는 단추와 함께 */
function drawLesson() {
  const [first, second] = (!lesson && BESIDE[view?.after]) || BESIDE.stuck;
  const lines = lesson?.lines ?? (view?.after === 'stuck' ? beside.lines : []);
  const from = Math.max(0, lines.length - SEEN);
  $('seen').hidden = lines.length === 0;
  $('seen').start = from + 1;
  $('seen').replaceChildren(
    ...lines.slice(from).map((line) => {
      const li = document.createElement('li');
      li.textContent = line;
      return li;
    }),
  );
  $('learn').hidden = lesson === null && !view?.after;
  button($('learned'), lesson || view?.after === 'stuck' ? lines.length > 0 && first : first);
  button($('quit'), second);
}

function button(el, to) {
  el.hidden = !to;
  if (!to) return;
  el.textContent = to[0];
  el.dataset.do = to[1];
}

/** 대화창으로 시작했으면 말풍선이 보이게 닫는다 */
function taught(msg) {
  const was = lesson;
  const lines = Array.isArray(msg.now?.lines) ? msg.now.lines.map((l) => text(l, 80)) : [];
  lesson = msg.now ? { lines } : null;
  beside = {
    lines: (msg.after?.now?.lines ?? []).map((l) => text(l, 80)),
    id: msg.after?.learned?.id ?? null,
  };
  if (lesson && !was && pose.chat) openChat(false);
  draw();
}

/** 모습이 바뀔 때만 다시 그린다 (자세는 자주 와서, 그때마다 그리면 움직임이 처음으로 돌아간다) */
let figure = '';
function pixel(mood) {
  // 누를 곳은 말풍선의 반대쪽에 있다
  const key = mood === 'hand' ? `hand ${pose.left}` : mood;
  if (key === figure) return;
  figure = key;
  $('body').innerHTML = OdPixel.stand(mood, pose.left);
}

/** 말풍선 · 대화창이 마우스를 받을 자리를 껍데기에 알린다. O.D와의 틈까지 넣어 지나가는 사이 닫히지 않게 */
let told = '';
function place() {
  const card = pose.chat || pose.bar ? chat : say;
  // 쉬는 모습의 말풍선은 마우스를 올렸을 때만 있다 (없으면 폭이 0)
  const shown =
    card.offsetWidth > 0 && (pose.chat || pose.bar || !pose.fold || lesson !== null || view?.after);
  const top = card.offsetTop - (pose.up ? 0 : 16);
  const box = shown
    ? [card.offsetLeft, Math.max(0, top), card.offsetWidth, card.offsetHeight + 16]
    : null;
  const args = { say: box, still: reduced.matches };
  const key = JSON.stringify(args);
  if (key === told) return;
  told = key;
  invoke('buddy_box', args);
}
const sizes = new ResizeObserver(place);
sizes.observe(say);
sizes.observe(chat);
reduced.addEventListener('change', place);

// 둥실둥실: 위아래 6px · 옆으로 3px. 쉬는 중 · 대화창이 열림 · 마우스를 올림 · 끄는 중 · 비킨 중 · 움직임 줄이기면 가만히.
// 가만히 있을 때는 그리기를 멈춘다 (쉬는 O.D가 늘 떠 있어도 컴퓨터를 쓰지 않게)
let grab = null;
let floating = false;
const calm = () =>
  view === null ||
  view.mood === 'idle' ||
  reduced.matches ||
  grab?.moved === true ||
  pose.chat ||
  pose.bar ||
  pose.aside ||
  pose.hover;
function float(now) {
  floating = !calm();
  const y = floating ? Math.sin(now / 620) * 6 : 0;
  const x = floating ? Math.sin(now / 1100) * 3 : 0;
  od.style.transform = `translate(${x}px, ${y}px)`;
  say.style.transform = `translate(${x}px, ${y * 0.6}px)`;
  // 높이 뜨면 그림자가 한 칸씩 넓어진다
  const out = Math.round(y / -6);
  $('shade').setAttribute('x', String(9 - out));
  $('shade').setAttribute('width', String(14 + out * 2));
  if (floating) requestAnimationFrame(float);
}
function wake() {
  if (floating || calm()) return;
  floating = true;
  requestAnimationFrame(float);
}

od.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || pose.bar) return;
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
  wake();
};
od.addEventListener('pointerup', drop);
od.addEventListener('pointercancel', drop);
od.addEventListener('click', () => {
  if (pose.bar) input.focus();
  else if (!dragged) openChat(!pose.chat);
  dragged = false;
});
$('see').addEventListener('click', () => toWeb(view?.chatId));
$('stop').addEventListener('click', () => send({ type: 'halt', reason: 'tray' }));
$('hide').addEventListener('click', () => send({ type: 'buddyHide' }));
for (const id of ['learned', 'quit'])
  $(id).addEventListener('click', () => {
    const what = $(id).dataset.do;
    send({ type: 'teach', do: what, ...(what === 'undo' ? { id: beside.id } : {}) });
  });

tauri?.event?.listen('hub', (e) => {
  let msg;
  try {
    msg = JSON.parse(String(e.payload));
  } catch {
    return;
  }
  if (msg?.type === 'talk') talked(msg);
  if (msg?.type === 'photo') photoTake(msg);
  if (msg?.type === 'teach') taught(msg);
  if (msg?.type === 'up') photoLost();
  if (msg?.type === 'asks' && Array.isArray(msg.items)) {
    bar.asks = msg.items.map((t) => text(t, 200));
    drawTalk();
  }
  if (msg?.type !== 'buddy') return;
  view = MOODS.includes(msg.mood)
    ? {
        mood: msg.mood,
        title: text(msg.title, 80),
        doing: text(msg.doing, 200),
        thought: text(msg.thought, 120),
        more: Math.max(0, Number(msg.more) || 0),
        moda: Math.max(0, Number(msg.moda) || 0),
        outside: msg.outside === true,
        chatId: text(msg.chatId, 40),
        after: Object.hasOwn(BESIDE, msg.after) ? msg.after : null,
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
