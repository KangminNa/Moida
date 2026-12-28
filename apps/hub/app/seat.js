// Moda 자리 고르기 (docs/허브.md 5i-2장). core의 seat{side}. app.js의 h · send · state를 쓴다 (함께 읽힌다)

const SEATS = [
  ['right', '오른쪽'],
  ['left', '왼쪽'],
  ['second', '둘째 모니터'],
  ['off', '끄기'],
];
const SEAT_NOTE = {
  right: '내가 컴퓨터를 쓰는 동안에는 일할 창을 화면 오른쪽으로 옮겨 놓고 일해요',
  left: '내가 컴퓨터를 쓰는 동안에는 일할 창을 화면 왼쪽으로 옮겨 놓고 일해요',
  second:
    '내가 컴퓨터를 쓰는 동안에는 일할 창을 둘째 모니터로 옮겨 놓고 일해요. 모니터가 하나면 오른쪽을 써요',
  off: '창을 옮기지 않아요. 가려진 창에서 일할 때는 앞으로 가져와도 되는지 물어요',
};

// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function seatView() {
  const side = state.seat?.side;
  if (!side) return null;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('desktop', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, 'Moda 자리'),
        h('div', { class: 'long' }, SEAT_NOTE[side]),
      ),
    ),
    h(
      'div',
      { class: 'seats', role: 'radiogroup', 'aria-label': 'Moda 자리' },
      SEATS.map(([key, name]) =>
        h(
          'button',
          {
            class: 'btn soft small',
            type: 'button',
            role: 'radio',
            'aria-checked': key === side ? 'true' : 'false',
            onclick: () => send({ type: 'seat', side: key }),
          },
          name,
        ),
      ),
    ),
    side !== 'off' &&
      h(
        'div',
        { class: 'pageset' },
        '일이 끝나면 원래 자리로 돌려놓아요. 그 창을 누르거나 옮기면 바로 멈춰요',
      ),
  );
}
