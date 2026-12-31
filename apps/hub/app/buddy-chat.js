// O.D 옆의 대화창 (5p-2, docs/허브.md). core의 talk{chatId, state, lines, error, message, live}를 그리고
// ask{text, redirect?, photos?} · askNew · halt · web{chatId?}를 보낸다. 승인은 웹에서만.
// 여닫기와 키보드는 껍데기의 buddy_chat{open, keys}: 보내면 키보드를 쓰던 앱에 돌려주고 창은 열어 둔다.
// 쓰는 동안 typing을 알린다 (글은 싣지 않는다): Moda가 손대기를 기다려, 쓰던 글자가 다른 앱으로 들어가지 않는다.
// 빠른 입력(5p-5, buddy-bar.js)일 때는 입력 칸과 최근에 시킨 말만 보인다. 보내면 닫히고 답이 오면 대화창이 열린다.
// 글은 textContent로만 넣는다. buddy.js보다 먼저 읽힌다
const $ = (id) => document.getElementById(id);
const tauri = window.__TAURI__;
const invoke = (name, args) => tauri?.core?.invoke(name, args)?.catch?.(() => {});
const send = (msg) => invoke('hub_send', { line: JSON.stringify(msg) });
const input = $('text');
const TYPING_MS = 400;
const STATE = {
  sending: '보내는 중',
  working: '하는 중',
  question: '답을 기다려요',
  approval: '승인을 기다려요',
  done: '끝',
  failed: '실패',
};
const ERROR = {
  no_login: '서버에 로그인하면 말할 수 있어요',
  offline: '서버에 닿지 않아요',
  too_long: '8000자까지예요. 긴 글은 웹에서 파일로 붙여 주세요',
  refused: '서버가 받지 않았어요',
};
/** 일하는 중에 보낸 말의 상태 (core의 TalkSays) */
const SAY = {
  now: '곧 읽어요',
  start: '시작하면 함께 읽어요',
  read: '읽었어요',
  apart: '따로 답해요',
  swap: '하던 데서 이어서 바꿔요',
};
let talk = null;
/** 지금 O.D가 보이는 일 (buddy.js가 준다) */
let shown = null;
let opened = false;
/** 한 줄 알림을 누르면 웹에서 열 세션 */
let elsewhere = null;
/** 막 보낸 글: 서버가 받지 못하면 입력 칸에 되돌린다 */
let sent = '';
let sentPhotos = [];
/** 붙여 둔 사진들 (photos.js) */
let photos = [];
let typedAt = 0;
/** 붙이지 못한 까닭 (다시 쓰면 지운다) */
let unpasted = '';

const openChat = (open) => invoke('buddy_chat', { open, keys: open });
const toWeb = (chatId) => send({ type: 'web', ...(chatId ? { chatId } : {}) });
const working = () => talk?.chatId && talk.state === 'working';

// biome-ignore lint/correctness/noUnusedVariables: buddy.js가 부른다
function talked(msg) {
  talk = msg;
  if ((sent || sentPhotos.length > 0) && talk.state !== 'sending') {
    if (talk.error && !input.value && photos.length === 0) {
      input.value = sent;
      photos = sentPhotos;
    }
    sent = '';
    sentPhotos = [];
  }
  // 빠른 입력으로 시킨 일의 답: 쓰던 앱의 키보드는 그대로 두고 옆에 보인다
  if (barAnswered(talk) && !opened) invoke('buddy_chat', { open: true, keys: false });
  drawTalk();
}

// biome-ignore lint/correctness/noUnusedVariables: buddy.js가 부른다
function drawChat(view, pose) {
  shown = view;
  $('chat').hidden = !pose.chat && !pose.bar;
  $('chat').style.setProperty('--tall', `${pose.tall}px`);
  const before = opened;
  opened = pose.chat || pose.bar;
  if (bar.open !== pose.bar) bar.pick = -1;
  bar.open = pose.bar;
  drawTalk();
  if (opened && !before) {
    input.focus();
    toEnd();
  }
}

const toEnd = () => {
  $('lines').scrollTop = $('lines').scrollHeight;
};

let drawn = '';
function drawTalk() {
  if (!opened) return;
  drawBar(input, $('recent'));
  const lines = Array.isArray(talk?.lines) ? talk.lines : [];
  const mine = shown?.chatId && shown.chatId === talk?.chatId;
  $('state').textContent =
    working() && (talk.live?.doing || (mine && shown.doing))
      ? talk.live?.doing || shown.doing
      : (STATE[talk?.state] ?? '');
  $('fresh').hidden = !talk?.chatId;
  $('fresh').disabled = talk?.state === 'sending';
  // O.D가 다른 세션을 보이는 중이면 (답을 기다림 · 실패 · 다른 일) 한 줄로 알리고, 누르면 웹에서 연다
  // 이 대화가 승인을 기다리면 그것부터
  const other = shown?.chatId && !mine ? shown : null;
  elsewhere = talk?.state === 'approval' ? talk.chatId : (other?.chatId ?? null);
  $('other').hidden = elsewhere === null;
  $('other').textContent =
    talk?.state === 'approval' ? '웹에서 승인하기' : other ? `${other.title} · ${other.doing}` : '';
  // 이 컴퓨터의 Moda가 쓰는 중인 답
  const live = working() && talk.live?.text ? [{ kind: 'live', text: talk.live.text }] : [];
  if (talk?.spent) live.push({ kind: 'progress', text: talk.spent });
  const key = JSON.stringify([lines, live]);
  if (key !== drawn) {
    drawn = key;
    // 새 줄이 오면 끝으로. 사람이 위를 읽고 있으면 그대로 둔다 (내가 방금 말했으면 끝으로)
    const list = $('lines');
    const end =
      lines.at(-1)?.kind === 'me' || list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.replaceChildren(
      ...[...lines, ...live].flatMap((l) => {
        const li = document.createElement('li');
        li.className = String(l.kind);
        li.textContent = String(l.text ?? '');
        const pics = photoSaid(l, 'li');
        const said = pics ? [pics, li] : [li];
        if (!SAY[l.say]) return said;
        const say = document.createElement('li');
        say.className = `me-say ${l.say}`;
        say.textContent = SAY[l.say];
        return [...said, say];
      }),
    );
    if (end) toEnd();
  }
  const error = talk?.error
    ? `${ERROR[talk.error] ?? '보내지 못했어요'}${talk.error === 'refused' && talk.message ? ` · ${talk.message}` : ''}`
    : unpasted || (input.value.length > ASK_MAX ? ERROR.too_long : '');
  $('error').hidden = !error;
  $('error').textContent = error;
  drawActs();
}

/** 일하는 중에 빈 칸이면 멈춤, 아니면 보내기 */
function drawActs() {
  const busy = working();
  $('pics').hidden = photos.length === 0;
  $('pics').replaceChildren(...photoRow(photos, drawTalk));
  const text = input.value.trim() !== '' || photos.length > 0;
  $('halt').hidden = !busy || text;
  $('go').hidden = busy && !text;
  const over = input.value.length > ASK_MAX;
  $('go').disabled = !text || over || talk?.state === 'sending' || !photos.every((p) => p.output);
  input.placeholder =
    talk?.state === 'question'
      ? '답하기'
      : talk?.chatId
        ? '이어서 말하기'
        : bar.open
          ? '무엇을 할까요?'
          : 'Moda에게 할 말';
  // 네 줄까지 늘어난다 (넘으면 칸 안에서 넘긴다)
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 96)}px`;
}

function ask(redirect) {
  const text = input.value.trim();
  if ((!text && photos.length === 0) || input.value.length > ASK_MAX) return;
  if (talk?.state === 'sending' || !photos.every((p) => p.output)) return;
  send({
    ...{ type: 'ask', text },
    ...(redirect && working() ? { redirect: true } : {}),
    ...(photos.length > 0 ? { photos: photos.map((p) => p.output) } : {}),
  });
  sent = text;
  sentPhotos = photos;
  photos = [];
  input.value = '';
  if (bar.open) {
    bar.waiting = true;
    openChat(false);
    return;
  }
  drawActs();
  // 말했으면 키보드는 쓰던 앱으로. 이어서 말하려면 칸을 누르거나 단축키
  input.blur();
  invoke('buddy_chat', { open: true, keys: false });
}

input.addEventListener('keydown', (e) => {
  if (!e.isComposing && e.keyCode !== 229 && barKey(e, input)) {
    e.preventDefault();
    drawTalk();
    return;
  }
  // 한글을 조합하는 중의 Enter · Esc는 글자를 끝내는 것이다 (WebKit은 229로만 알린다)
  if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter' || e.shiftKey) return;
  e.preventDefault();
  ask(e.altKey);
});
input.addEventListener('input', () => {
  unpasted = '';
  drawTalk();
  if (Date.now() - typedAt < TYPING_MS) return;
  typedAt = Date.now();
  send({ type: 'typing' });
});
pasteOn(
  input,
  (why) => {
    unpasted = why;
    drawTalk();
  },
  (files) => photoAdd(photos, files, drawTalk),
);
// 돌려준 키보드를 다시 받는다 (패널은 스스로 키보드를 가져오지 않는다)
input.addEventListener('pointerdown', () => {
  if (!bar.open) openChat(true);
});
// 빠른 입력은 다른 창으로 가면 닫힌다. 막 열릴 때 초점이 오가는 것은 세지 않는다
window.addEventListener('blur', () =>
  setTimeout(() => {
    if (bar.open && !document.hasFocus()) invoke('buddy_blur');
  }, 120),
);
$('recent').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const text = e.target.closest('[data-text]')?.dataset.text;
  if (text) barFill(input, text);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && opened && !e.isComposing && e.keyCode !== 229) openChat(false);
});
$('go').addEventListener('click', () => ask(false));
$('halt').addEventListener('click', () => send({ type: 'halt', reason: 'tray' }));
$('fresh').addEventListener('click', () => {
  send({ type: 'askNew' });
  input.focus();
  if (!bar.open) openChat(true);
});
$('web').addEventListener('click', () => toWeb(talk?.chatId));
$('other').addEventListener('click', () => toWeb(elsewhere));
$('close').addEventListener('click', () => openChat(false));
