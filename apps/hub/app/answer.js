// 답장 지켜보기 (V5b, docs/허브.md 5z-3장): 사람이 누르기를 기다리는 답과 지켜보는 대화들. app.js보다 먼저 싣는다
// h · icon · send · clock · state는 app.js의 것이다

const WATCH_STATES = {
  watching: '지켜보는 중',
  heard: '새 말에 답을 준비하는 중',
  drafted: '보내기를 기다리는 중',
  sending: '보내는 중',
};
/** 잠시 쉬는 까닭 */
const WATCH_PAUSED = {
  minimized: '창이 최소화돼 있어요',
  other_site: '브라우저가 다른 탭을 보고 있어요',
  other_chat: '다른 대화가 열려 있어요',
  scrolled: '대화를 맨 아래로 내려 주세요',
  unreadable: '대화를 읽지 못했어요',
  paused: '이 컴퓨터가 멈춰 있어요',
};

/** 지금 탭 맨 위: 답마다 카드 하나, 그 아래 지켜보는 대화들 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 지금 탭이 부른다
function answerCards() {
  if (state.watches.length === 0) return null;
  return [
    ...state.watches.filter((w) => w.draft).map(draftCard),
    h('div', { class: 'lab' }, '답장 지켜보기'),
    h('div', { class: 'card grants watches' }, state.watches.map(watchRow)),
  ];
}

/** 답마다 입력 칸 하나를 계속 쓴다: 다시 그려도 고치던 글과 커서가 남는다 */
function answerInput(draft) {
  const kept = state.answers.get(draft.id);
  if (kept) return kept;
  const input = h('textarea', {
    class: 'talk-in',
    rows: 3,
    maxlength: 1000,
    'aria-label': '보낼 답',
  });
  input.value = draft.text;
  state.answers.set(draft.id, input);
  return input;
}

function draftCard(w) {
  const { draft } = w;
  const busy = w.state === 'sending';
  const input = answerInput(draft);
  input.disabled = busy;
  const answer = (ok) => {
    if (ok && !input.value.trim()) return input.focus();
    send({ type: 'answer', id: draft.id, ok, ...(ok ? { text: input.value.trim() } : {}) });
  };
  return h(
    'div',
    { class: 'card ask' },
    h('div', { class: 'h2' }, `${w.partner} 님에게 이렇게 답할까요?`),
    h('div', { class: 'note' }, w.app),
    draft.said.length > 0 &&
      h(
        'div',
        { class: 'talk-lines' },
        draft.said.map((t) => h('div', { class: 'talk-line' }, t)),
      ),
    input,
    draft.error && h('div', { class: 'talk-line failed', role: 'alert' }, draft.error),
    h(
      'div',
      { class: 'talk-ft' },
      h(
        'button',
        { class: 'btn soft', type: 'button', disabled: busy, onclick: () => answer(false) },
        '보내지 않기',
      ),
      h(
        'button',
        { class: 'btn accent', type: 'button', disabled: busy, onclick: () => answer(true) },
        busy ? '보내는 중' : '보내기',
      ),
    ),
  );
}

function watchRow(w) {
  const now =
    w.state === 'paused'
      ? `잠시 멈춤 · ${WATCH_PAUSED[w.reason] ?? '화면을 볼 수 없어요'}`
      : (WATCH_STATES[w.state] ?? '');
  return h(
    'div',
    { class: 'gl' },
    h(
      'div',
      { class: 'w' },
      h('div', null, `${w.partner} · ${w.app}`),
      h('div', null, `${now} · ${w.replies}/${w.max} · ${clock(w.until)}까지`),
    ),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        onclick: () => send({ type: 'watchOff', id: w.id }),
      },
      '멈추기',
    ),
  );
}
