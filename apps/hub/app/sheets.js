// 배운 순서 (docs/허브.md 5m-2장). core의 sheets{items[{id, where, feature, steps[], stuck[], ok}]}. app.js의 h · send · state를 쓴다 (함께 읽힌다)

// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function sheetsView() {
  const items = Array.isArray(state.sheets?.items) ? state.sheets.items : [];
  if (items.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '배운 순서'),
    h('div', { class: 'card grants' }, items.map(sheetRow)),
    h(
      'div',
      { class: 'hint' },
      icon('lock', 14),
      '이 컴퓨터에만 저장하고 보낸 글은 저장하지 않아요',
    ),
  ];
}

function sheetRow(s) {
  const open = state.sheetOpen === s.id;
  const times = s.ok > 0 ? `이 순서로 ${s.ok}번 성공` : '한 번 성공해서 저장했어요';
  return h(
    'div',
    { class: 'sheet' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('desktop', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, `${s.where} · ${s.feature}`),
        h('div', null, s.steps.length > 0 ? times : '아직 성공한 적이 없어요'),
      ),
      h(
        'button',
        {
          class: 'btn soft small',
          type: 'button',
          'aria-expanded': open ? 'true' : 'false',
          'aria-label': `${s.where} ${s.feature} 순서 ${open ? '접기' : '보기'}`,
          onclick: () => {
            state.sheetOpen = open ? null : s.id;
            render();
          },
        },
        open ? '접기' : '보기',
      ),
      h(
        'button',
        {
          class: 'btn soft small',
          type: 'button',
          'aria-label': `${s.where} ${s.feature} 순서 지우기`,
          onclick: () => send({ type: 'sheetOff', id: s.id }),
        },
        '지우기',
      ),
    ),
    s.stuck.map((line) => h('div', { class: 'pageset' }, `막힌 곳: ${line}`)),
    open &&
      s.steps.length > 0 &&
      h(
        'ol',
        { class: 'pageset sheetsteps' },
        s.steps.map((line) => h('li', null, line)),
      ),
  );
}
