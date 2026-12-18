// 앱에서 Moda에게 바로 맡기기 (T7). core의 talk{chatId, state, lines, error, message}를 그리고
// 입력은 ask{text} · 새 대화는 askNew로 보낸다. 승인은 웹 콘솔에서만 한다.
// 글은 h()의 글 자식(textContent)으로만 넣는다 (Moda · 서버에서 온 글이 섞인다). app.js보다 먼저 읽힌다
const TALK_MAX = 1000;
const TALK_STATE = {
  sending: '보내는 중',
  working: '하는 중',
  question: '물어봐요',
  approval: '승인 기다림',
  done: '끝',
  failed: '실패',
};
const TALK_ERROR = {
  no_login: '서버에 로그인하면 시킬 수 있어요',
  offline: '서버에 닿지 않아요 · 잠시 뒤 다시 이어요',
  too_long: '1000자까지예요 · 긴 일은 콘솔에서',
  refused: '서버가 받지 않았어요',
};
// 입력 칸은 하나를 계속 쓴다: 소식이 올 때마다 화면을 다시 그려도 쓰던 글 · 커서가 남는다 (render가 포커스를 되돌린다)
let talkInput = null;

// biome-ignore lint/correctness/noUnusedVariables: app.js의 지금 탭이 부른다
function talkView() {
  const t = state.talk;
  const lines = Array.isArray(t?.lines) ? t.lines : [];
  const busy = t?.state === 'sending';
  const go = () => {
    const text = talkInput.value.trim();
    if (!text || state.talk?.state === 'sending') return;
    send({ type: 'ask', text });
    talkInput.value = '';
  };
  talkInput ??= h('textarea', {
    class: 'field talk-in',
    rows: 2,
    maxlength: TALK_MAX,
    onkeydown: (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        go();
      }
    },
  });
  talkInput.placeholder = t?.chatId ? '이어서 말하기' : 'Moda에게 맡길 일';
  const input = talkInput;
  const error = t?.error
    ? `${TALK_ERROR[t.error] ?? '보내지 못했어요'}${t.error === 'refused' && t.message ? ` · ${t.message}` : ''}`
    : null;
  return h(
    'div',
    { class: 'card talk' },
    h(
      'div',
      { class: 'top' },
      h('div', { class: 'h2' }, 'Moda에게 맡기기'),
      t?.chatId && TALK_STATE[t.state] && h('span', { class: 'chip' }, TALK_STATE[t.state]),
    ),
    lines.length > 0 &&
      h(
        'div',
        { class: 'talk-lines' },
        lines.map((l) => h('div', { class: `talk-line ${l.kind}` }, String(l.text ?? ''))),
      ),
    error && h('div', { class: 'note bad' }, error),
    h('div', { class: 'note' }, '비밀번호 · 키는 넣지 마세요. 승인은 콘솔에서 해요'),
    input,
    h(
      'div',
      { class: 'talk-ft' },
      t?.chatId &&
        h(
          'button',
          {
            class: 'btn soft',
            type: 'button',
            disabled: busy,
            onclick: () => send({ type: 'askNew' }),
          },
          '새 대화',
        ),
      t?.state === 'approval' &&
        h(
          'button',
          { class: 'btn soft', type: 'button', onclick: openWeb, disabled: !state.status?.web },
          '승인 보기',
        ),
      h('button', { class: 'btn accent', type: 'button', disabled: busy, onclick: go }, '보내기'),
    ),
  );
}
