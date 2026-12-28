// 화면을 잠깐 써야 하는 앱: 뒤에 있으면 되지 않는 앱 (docs/허브.md 5i-4장). core의 ways{items[{app, front, keys[], ask, old}]}. app.js의 h · send · state를 쓴다 (함께 읽힌다)

const WAYS = [
  ['never', '손을 떼면 바로 하기'],
  ['each', '매번 묻기'],
];

// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function waysView() {
  const items = Array.isArray(state.ways?.items) ? state.ways.items : [];
  if (items.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '화면을 잠깐 써야 하는 앱'),
    h('div', { class: 'card grants' }, items.map(wayRow)),
    h(
      'div',
      { class: 'hint' },
      icon('lock', 14),
      '다른 창을 쓰는 동안에는 Moda가 다룰 수 없는 앱이에요. 이 컴퓨터에만 저장해요',
    ),
  ];
}

function wayNote(w) {
  if (w.old) return '오래돼서 다음에는 화면을 쓰지 않고 다시 해 봐요';
  const keys = w.keys.length > 0 ? `${w.keys.map(wayKey).join(' · ')} 키 대신 단추를 눌러요` : '';
  if (!w.front) return keys;
  return w.ask === 'never'
    ? '키보드와 마우스를 3초 쉬면 창을 앞으로 가져와요'
    : '일을 시작할 때 화면을 써도 되는지 물어요';
}

const wayKey = (key) => key.slice(0, 1).toUpperCase() + key.slice(1);

function wayRow(w) {
  return h(
    'div',
    null,
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('desktop', 16)),
      h('div', { class: 'w' }, h('div', null, w.app), h('div', { class: 'long' }, wayNote(w))),
      h(
        'button',
        {
          class: 'btn soft small',
          type: 'button',
          'aria-label': `${w.app} 지우기`,
          onclick: () => send({ type: 'way', id: w.app, ask: null }),
        },
        '지우기',
      ),
    ),
    w.front &&
      h(
        'div',
        { class: 'seats two', role: 'radiogroup', 'aria-label': `${w.app} 화면 쓰기` },
        WAYS.map(([key, name]) =>
          h(
            'button',
            {
              class: 'btn soft small',
              type: 'button',
              role: 'radio',
              'aria-checked': key === w.ask ? 'true' : 'false',
              onclick: () => send({ type: 'way', id: w.app, ask: key }),
            },
            name,
          ),
        ),
      ),
  );
}
