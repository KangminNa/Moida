// 할 수 있는 일 (T8c). core의 commands{items[{name, summary, hands}]}: 서버가 이 컴퓨터의 손 · OS에 맞춰 내려보낸 명령 책이다.
// 보기만 한다: 부르는 것은 Moda이고, 끄기 · 판 고르기는 웹 콘솔(컴퓨터 › 명령)에서. app.js보다 먼저 읽힌다
const HAND_LABEL = { browser: '브라우저', files: '파일', shell: '셸', desktop: '데스크톱' };

// biome-ignore lint/correctness/noUnusedVariables: app.js의 일 탭이 부른다
function commandsView() {
  const items = Array.isArray(state.commands) ? state.commands : [];
  const list = items.map((c) =>
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, c.summary || c.name),
        h(
          'div',
          null,
          [c.name, ...(c.hands ?? []).map((hand) => HAND_LABEL[hand] ?? hand)].join(' · '),
        ),
      ),
    ),
  );
  return [
    h(
      'div',
      { class: 'body' },
      h(
        'div',
        { class: 'card grants' },
        list.length ? list : h('div', { class: 'empty' }, '서버에 붙으면 받아요'),
      ),
      h(
        'div',
        { class: 'hint' },
        icon('lock', 14),
        `${items.length}개 · Moda가 골라 부르고, 권한을 준 손만 움직여요`,
      ),
    ),
  ];
}
