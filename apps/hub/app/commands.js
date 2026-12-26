// 할 수 있는 일 (T8c). core의 commands{items[{name, summary, hands}]}: 서버가 이 컴퓨터의 손 · OS에 맞춰 내려보낸 명령 책이다.
// 보기만 한다: 부르는 것은 Moda이고, 끄기 · 판 고르기는 웹(컴퓨터 › 명령)에서. app.js보다 먼저 읽힌다
const HAND_LABEL = { browser: '브라우저', files: '파일', shell: '셸', desktop: '데스크톱' };

// biome-ignore lint/correctness/noUnusedVariables: works.js가 부른다
function commandsCard() {
  const items = Array.isArray(state.commands) ? state.commands : [];
  if (items.length === 0) return null;
  const open = state.commandsOpen === true;
  return [
    h(
      'button',
      {
        class: 'text more',
        type: 'button',
        'aria-expanded': open ? 'true' : 'false',
        onclick: () => {
          state.commandsOpen = !open;
          render();
        },
      },
      open ? '접기' : `바로 할 수 있는 일 ${items.length}개 보기`,
    ),
    open &&
      h(
        'div',
        { class: 'card grants' },
        items.map((c) =>
          h(
            'div',
            { class: 'gl' },
            h(
              'div',
              { class: 'w' },
              h('div', null, c.summary || c.name),
              h('div', null, (c.hands ?? []).map((hand) => HAND_LABEL[hand] ?? hand).join(' · ')),
            ),
          ),
        ),
      ),
  ];
}
