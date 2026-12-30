// 웹에서 준 새 권한을 이 컴퓨터에서 허용 · 거절 (docs/허브.md 5z-4장). app.js의 h · icon · send · state · steady를 쓴다 (함께 읽힌다).
// Moda는 이 앱의 창을 다루지 못하므로 여기서 누른 것은 이 컴퓨터 앞의 사람이 누른 것이다

/** 대화 · 권한 탭 맨 위의 카드. 답을 보내면 서버가 다시 보내는 목록에서 빠진다 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js · app.js가 부른다
function waitCards() {
  const cards = state.waits.map((g) => {
    const answer = (ok) => () => {
      answered();
      state.waits = state.waits.filter((x) => x.id !== g.id);
      send({ type: 'grantAnswer', grantId: g.id, ok });
      render();
    };
    return h(
      'div',
      { class: 'card ask' },
      h('div', { class: 'h2' }, 'Moda에게 이 권한을 줄까요?'),
      h('div', { class: 'note' }, '웹에서 준 권한이에요. 허용해야 켜져요'),
      h(
        'div',
        { class: 'gl' },
        h('div', { class: 'ico' }, icon(g.hand, 16)),
        h(
          'div',
          { class: 'w' },
          h('div', null, g.target || '(전체)'),
          h('div', null, HANDS[g.hand] ?? g.hand),
        ),
        modeChip(g.mode),
      ),
      h(
        'div',
        { class: 'talk-ft' },
        h('button', { class: 'btn soft', type: 'button', onclick: answer(false) }, '거절'),
        steady(
          g.id,
          h('button', { class: 'btn accent', type: 'button', onclick: answer(true) }, '허용'),
        ),
      ),
    );
  });
  return [webAddAsk(), ...cards].filter(Boolean);
}

/** 웹에서 고른 저장소를 받아도 되는지 (docs/허브.md 5d-8장). 새 폴더에 받는 것은 처음 한 번만 묻는다 */
function webAddAsk() {
  const ask = state.webAdd?.ask;
  if (!ask) return null;
  const own = ask.kind === 'open';
  const answer = (ok) => () => {
    answered();
    state.webAdd = { ...state.webAdd, ask: null };
    send({ type: 'github', do: 'answer', ok });
    render();
  };
  return h(
    'div',
    { class: 'card ask' },
    h(
      'div',
      { class: 'h2' },
      own ? '웹에서 고른 폴더를 열까요?' : '웹에서 고른 저장소를 이 컴퓨터로 받을까요?',
    ),
    h(
      'div',
      { class: 'note' },
      own
        ? '이 폴더의 파일과 명령을 Moda에게 허용해요'
        : '새 폴더를 만들어 받고 그 폴더의 파일과 명령을 허용해요. 허용하면 다음부터 묻지 않아요',
    ),
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('files', 16)),
      h('div', { class: 'w' }, h('div', null, ask.name), h('div', { class: 'long' }, ask.to)),
    ),
    h(
      'div',
      { class: 'talk-ft' },
      h('button', { class: 'btn soft', type: 'button', onclick: answer(false) }, '거절'),
      steady(
        `web:${ask.kind}:${ask.to}`,
        h('button', { class: 'btn accent', type: 'button', onclick: answer(true) }, '허용'),
      ),
    ),
  );
}

/** 웹에서 고른 저장소를 묻지 않고 받는 중이면 끌 수 있게 (권한 화면) */
// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function webAddCard() {
  if (!state.webAdd?.on) return null;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('files', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, '웹에서 고른 저장소 받기'),
        h('div', { class: 'long' }, '새 폴더에 받을 때 묻지 않아요. 끄면 다음에 다시 물어요'),
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': 'true',
        'aria-label': '웹에서 고른 저장소 받기 끄기',
        onclick: () => send({ type: 'github', do: 'askAgain' }),
      }),
    ),
  );
}
