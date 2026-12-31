// 알려 주거나 알아낸 아이콘 이름 (docs/허브.md 8n-2 · 8n-3장). core의 labels{items[{id, site, name, photo, at, chatId, found}]}.
// 권한 탭의 목록과 알려 준 대화의 카드. app.js의 h · send · state를 쓴다 (함께 읽힌다)

const labelItems = () => (Array.isArray(state.labels?.items) ? state.labels.items : []);

// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function labelsView() {
  const items = labelItems();
  if (items.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '아이콘 이름'),
    h('div', { class: 'card grants' }, items.map(labelRow)),
    h('div', { class: 'hint' }, icon('lock', 14), '아이콘 사진과 이름은 이 컴퓨터에만 저장해요'),
  ];
}

function labelRow(l) {
  return h(
    'div',
    { class: 'gl' },
    h(
      'div',
      { class: 'ico labpic' },
      l.photo
        ? h('img', { src: `data:image/jpeg;base64,${l.photo}`, alt: '' })
        : icon('desktop', 16),
    ),
    h(
      'div',
      { class: 'w' },
      h('div', null, l.name),
      h('div', null, `${l.site} · ${l.found ? 'Moda가 알아낸 이름' : '직접 알려 준 이름'}`),
    ),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        'aria-label': `${l.site} ${l.name} 이름 지우기`,
        onclick: () => send({ type: 'labelOff', id: l.id }),
      },
      '지우기',
    ),
  );
}

/** 답 하나 뒤에 붙는 카드: 그 답을 쓰기 전에 저장한 것. 서버와 시계가 어긋나 갈 데가 없으면 마지막 답에 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function labelCards(lines, i, t) {
  if (lines[i].kind !== 'final') return null;
  const finals = lines.filter((l) => l.kind === 'final');
  const time = (l) => Date.parse(l.at) || 0;
  const home = (l) =>
    finals.find((f) => time(f) >= time(l)) ?? (t.state === 'working' ? null : finals.at(-1));
  const items = labelItems().filter((l) => l.chatId === t.chatId && home(l) === lines[i]);
  if (items.length === 0) return null;
  return h('div', { class: 'card grants labcards' }, items.map(labelRow));
}
