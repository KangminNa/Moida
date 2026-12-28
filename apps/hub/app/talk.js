// 대화 탭 (앱의 첫 화면, docs/허브.md 8d장). core의 talk{chatId, state, lines, error, message, live{doing, text}, spent}를 그리고
// 입력은 ask{text, redirect?} · 새 대화는 askNew · 멈춤은 workStop{chatId}로 보낸다. 승인과 긴 결과는 웹에서 본다.
// 글은 h()의 글 자식(textContent)으로만 넣는다 (Moda · 서버에서 온 글이 섞인다). app.js보다 먼저 읽힌다
/** 이보다 긴 답은 앞부분만 보이고 나머지는 웹에서 */
const ANSWER_MAX = 480;
const TALK_ERROR = {
  no_login: '서버에 로그인하면 시킬 수 있어요',
  offline: '서버에 닿지 않아요. 잠시 뒤 다시 이어요',
  too_long: '8000자까지 쓸 수 있어요. 긴 글은 웹에서 파일로 붙여 주세요',
  refused: '서버가 받지 않았어요',
};
const EXAMPLES = [
  '다운로드 폴더 정리해줘',
  '크롬에서 메일 열어줘',
  '다운로드에서 제일 큰 파일 뭐야?',
];
// 입력 칸은 하나를 계속 쓴다: 소식이 올 때마다 화면을 다시 그려도 쓰던 글 · 커서가 남는다 (render가 포커스를 되돌린다)
let talkInput = null;
/** 붙이지 못한 까닭 (다시 쓰면 지운다) */
let talkUnpasted = '';
/** 지금 넘치는가 (바뀔 때만 다시 그린다) */
let talkOver = false;

const talkBusy = () => Boolean(state.talk?.chatId && state.talk.state === 'working');

/** Alt+Enter(redirect)는 하던 일을 멈추고 이 말로 바꾼다 (H4h). 하는 중이 아니면 그냥 보내기 */
function talkGo(redirect = false) {
  const text = talkInput.value.trim();
  if (!text || talkInput.value.length > ASK_MAX || state.talk?.state === 'sending') return;
  send(redirect && talkBusy() ? { type: 'ask', text, redirect: true } : { type: 'ask', text });
  talkInput.value = '';
  state.follow = true;
  render();
}

function talkGrow() {
  talkInput.style.height = 'auto';
  talkInput.style.height = `${Math.min(talkInput.scrollHeight, 120)}px`;
}

function talkField() {
  if (!talkInput) {
    talkInput = h('textarea', {
      class: 'box-in',
      rows: 1,
      'aria-label': 'Moda에게 할 말',
      oninput: () => {
        talkGrow();
        if (talkUnpasted || talkInput.value.length > ASK_MAX !== talkOver) {
          talkOver = talkInput.value.length > ASK_MAX;
          talkUnpasted = '';
          render();
        }
        document.querySelector('.box .acts')?.replaceWith(talkActs());
      },
      onkeydown: (e) => {
        // 한글을 조합하는 중의 Enter는 글자를 끝내는 것이다 (WebKit은 229로만 알린다)
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        talkGo(e.altKey);
      },
    });
    pasteOn(talkInput, (why) => {
      talkUnpasted = why;
      if (why) render();
    });
  }
  const t = state.talk;
  talkInput.placeholder = talkBusy()
    ? '덧붙이기'
    : t?.state === 'question'
      ? '답하기'
      : t?.chatId
        ? '이어서 말하기'
        : 'Moda에게 맡길 일';
  return talkInput;
}

/** 일하는 중에 빈 칸이면 멈춤, 쓰면 바꾸기 · 덧붙이기. 아니면 보내기 */
function talkActs() {
  const busy = talkBusy();
  const text = talkInput.value.trim() !== '';
  const button = (label, kind, onclick, more = {}) =>
    h('button', { class: `btn ${kind} small`, type: 'button', onclick, ...more }, label);
  return h(
    'div',
    { class: 'acts' },
    busy &&
      !text &&
      button('멈춤', 'dark', () => send({ type: 'workStop', chatId: state.talk.chatId })),
    busy &&
      text &&
      button('바꾸기', 'soft', () => talkGo(true), {
        title: '하던 일을 멈추고 이 말로 (Alt+Enter)',
      }),
    (!busy || text) &&
      button(busy ? '덧붙이기' : '보내기', 'accent', () => talkGo(), {
        disabled: !text || talkInput.value.length > ASK_MAX || state.talk?.state === 'sending',
      }),
  );
}

/** **굵게** · `코드`만 살린다. 나머지 md 표시는 빼고 글로 */
function answerText(raw) {
  const text = String(raw ?? '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1');
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((part) => {
    if (/^\*\*.+\*\*$/.test(part)) return h('b', null, part.slice(2, -2));
    if (/^`.+`$/.test(part)) return h('code', null, part.slice(1, -1));
    return part;
  });
}

const webLinkButton = (label, chatId, main = false) =>
  h(
    'button',
    { class: main ? 'link main' : 'link', type: 'button', onclick: () => openWeb(chatId) },
    label,
    icon('out', 13, 2),
  );

function talkLine(l, chatId) {
  const text = String(l.text ?? '');
  if (l.kind === 'me') return h('div', { class: 'me' }, text);
  if (l.kind === 'progress') return h('div', { class: 'did' }, text);
  const long = l.kind === 'final' && text.length > ANSWER_MAX;
  // 표와 코드 묶음은 이 폭에서 읽을 수 없다
  const block = l.kind === 'final' ? text.search(/^(\||```)/m) : -1;
  const cut = block >= 0 ? Math.min(block, ANSWER_MAX) : ANSWER_MAX;
  const shown = long || block >= 0 ? text.slice(0, cut).trimEnd() : text;
  return [
    shown &&
      h(
        'div',
        { class: `a ${l.kind}` },
        answerText(long && cut === ANSWER_MAX ? `${shown}…` : shown),
      ),
    (long || block >= 0) && webLinkButton('전체는 웹에서 보기', chatId),
  ];
}

/** 지금 하는 일 한 줄과 쓰는 중인 글 */
function talkLive(t) {
  if (t.state !== 'working') return null;
  const last = t.lines.at(-1);
  const doing = t.live?.doing || (last?.kind === 'me' ? '생각하는 중' : '');
  return [
    doing && h('div', { class: 'did on' }, doing),
    t.live?.text && h('div', { class: 'a' }, h('span', { class: 'live' }, answerText(t.live.text))),
  ];
}

function helloView() {
  return h(
    'div',
    { class: 'hello' },
    h('div', { class: 'big' }, OdPixel.face(3)),
    h('div', { class: 'h1' }, '무엇을 할까요?'),
    h(
      'div',
      { class: 'try' },
      EXAMPLES.map((text) =>
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              talkField().value = text;
              render();
              talkInput.focus();
            },
          },
          text,
        ),
      ),
    ),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function talkView() {
  const t = state.talk;
  const lines = Array.isArray(t?.lines) ? t.lines : [];
  const pv = state.preview;
  const cards = [
    setupPending() && setupView(),
    answerCards(),
    waitCards(),
    askCards(),
    autoAskView(),
  ]
    .flat(3)
    .filter(Boolean);
  const error = t?.error
    ? `${TALK_ERROR[t.error] ?? '보내지 못했어요'}${t.error === 'refused' && t.message ? ` · ${t.message}` : ''}`
    : talkUnpasted || (talkInput?.value.length > ASK_MAX ? TALK_ERROR.too_long : '');
  return [
    h(
      'div',
      { class: 'body talk', 'data-keep': 'talk' },
      cards.length > 0 && h('div', { class: 'cards' }, cards),
      lines.length === 0 && (cards.length === 0 ? helloView() : null),
      lines.length > 0 &&
        h(
          'div',
          { class: 'log', role: 'log', 'aria-label': 'Moda와 나눈 대화' },
          h('i', { class: 'push' }),
          lines.flatMap((l) => talkLine(l, t.chatId)),
          talkLive({ ...t, lines }),
          t.spent && h('div', { class: 'did spent' }, t.spent),
          t.state === 'approval' && webLinkButton('웹에서 승인하기', t.chatId, true),
        ),
    ),
    error && h('div', { class: 'line bad', role: 'alert' }, error),
    pv.on &&
      h(
        'div',
        { class: 'line pv' },
        h('span', null, pv.skipped > 0 ? `미리 본 동작 ${pv.skipped}개` : '미리 보기 켜짐'),
        pv.skipped > 0 &&
          t?.chatId &&
          setupButton(
            '이대로 하기',
            () => {
              // 미리 보기를 끄고 같은 대화에 다시 시킨다
              send({ type: 'preview', on: false });
              send({ type: 'ask', text: '미리 본 대로 해 줘' });
            },
            true,
          ),
        setupButton('끄기', () => send({ type: 'preview', on: false })),
      ),
    lines.length > 0 &&
      h(
        'div',
        { class: 'line' },
        h('span', null, '승인과 긴 결과는 웹에서 봐요'),
        h(
          'button',
          {
            class: 'text',
            type: 'button',
            disabled: t?.state === 'sending',
            onclick: () => {
              send({ type: 'askNew' });
              talkInput.focus();
            },
          },
          '새 대화',
        ),
      ),
    h('div', { class: 'box' }, talkField(), talkActs()),
  ];
}
