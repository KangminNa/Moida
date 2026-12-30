// 웹에서 준 새 권한을 이 컴퓨터에서 허용 · 거절 (docs/허브.md 5z-4장). app.js의 h · icon · send · state · steady를 쓴다 (함께 읽힌다).
// Moda는 이 앱의 창을 다루지 못하므로 여기서 누른 것은 이 컴퓨터 앞의 사람이 누른 것이다

/** 대화 · 권한 탭 맨 위의 카드. 답을 보내면 서버가 다시 보내는 목록에서 빠진다 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js · app.js가 부른다
function waitCards() {
  return state.waits.map((g) => {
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
}
