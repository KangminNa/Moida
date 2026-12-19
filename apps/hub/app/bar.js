// 떠 있는 입력 바 (H4h). core의 talk{state, lines, error}를 듣고, Enter는 ask{text}(일하는 중이면 덧붙이기),
// ⌥Enter는 ask{text, redirect}(하던 일을 멈추고 이 말로), Esc는 창을 숨긴다. 승인 · 고르기는 웹 콘솔에서만.
// 글은 textContent로만 넣는다 (Moda · 서버에서 온 글이 섞인다)
const tauri = window.__TAURI__;
const input = document.getElementById('text');
const stateLine = document.getElementById('state');
const list = document.getElementById('lines');
const STATE = {
  sending: '보내는 중',
  working: '하는 중 · Enter 덧붙이기 · ⌥Enter 바꾸기',
  question: 'Moda가 물어봐요 · 답을 적어요',
  approval: '승인 기다림 · 웹 콘솔에서',
  done: '끝',
  failed: '실패',
};
const ERROR = {
  no_login: '서버에 로그인하면 맡길 수 있어요',
  offline: '서버에 닿지 않아요',
  too_long: '1000자까지예요',
  refused: '서버가 받지 않았어요',
};
let talk = null;

function send(msg) {
  tauri?.core?.invoke('hub_send', { line: JSON.stringify(msg) });
}

function hide() {
  tauri?.window?.getCurrentWindow?.().hide();
}

function draw() {
  const error = talk?.error ? (ERROR[talk.error] ?? '보내지 못했어요') : null;
  stateLine.textContent = error ?? STATE[talk?.state] ?? '';
  const lines = Array.isArray(talk?.lines) ? talk.lines.filter((l) => l.kind !== 'me') : [];
  list.replaceChildren(
    ...lines.slice(-3).map((l) => {
      const li = document.createElement('li');
      li.className = l.kind === 'final' ? 'final' : '';
      li.textContent = String(l.text ?? '').slice(0, 400);
      return li;
    }),
  );
}

input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    hide();
    return;
  }
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const text = input.value.trim();
  if (!text || talk?.state === 'sending') return;
  const working = talk?.state === 'working';
  send(e.altKey && working ? { type: 'ask', text, redirect: true } : { type: 'ask', text });
  input.value = '';
});

tauri?.event?.listen('hub', (e) => {
  let msg;
  try {
    msg = JSON.parse(String(e.payload));
  } catch {
    return;
  }
  if (msg.type !== 'talk') return;
  talk = msg;
  draw();
});
tauri?.event?.listen('bar', () => input.focus());
window.addEventListener('blur', hide);
send({ type: 'hello' });
draw();
