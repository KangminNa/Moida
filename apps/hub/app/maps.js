// 사이트 지도 (docs/허브.md 8n-6장). core의 maps{items[{site, count}]}. app.js의 h · send · state를 쓴다 (함께 읽힌다)

// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function mapsView() {
  const items = Array.isArray(state.maps?.items) ? state.maps.items : [];
  if (items.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '사이트 지도'),
    h('div', { class: 'card grants' }, items.map(mapRow)),
    h(
      'div',
      { class: 'hint' },
      icon('lock', 14),
      '눌러 본 메뉴와 칸의 이름을 이 컴퓨터에만 저장해요. 쓴 글은 저장하지 않아요',
    ),
  ];
}

function mapRow(m) {
  return h(
    'div',
    { class: 'gl' },
    h('div', { class: 'ico' }, icon('desktop', 16)),
    h(
      'div',
      { class: 'w' },
      h('div', null, m.site),
      h('div', null, `화면 ${m.count}개를 기억해요`),
    ),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        'aria-label': `${m.site} 지도 지우기`,
        onclick: () => send({ type: 'mapOff', id: m.site }),
      },
      '지우기',
    ),
  );
}
