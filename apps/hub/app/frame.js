// 앱 화면의 테두리 (docs/허브.md 8d장): 맨 왼쪽 아이콘 줄 · 알림 · 할 일 화면 · 맨 아래 상태 줄. app.js보다 먼저 읽힌다
/** 사람을 기다리는 것의 수 */
const frameWaits = () =>
  state.waits.length +
  (state.webAdd?.ask ? 1 : 0) +
  state.asks.length +
  state.watches.filter((w) => w.draft).length +
  heldItems().filter((i) => i.state === 'held' || i.state === 'pressed').length +
  jobAll().filter(jobWaits).length;
const frameTodos = () => (state.todos?.items ?? []).filter((i) => i.stage !== 'doing').length;

function railButton(name, label, on, go, count = 0) {
  return h(
    'button',
    {
      type: 'button',
      title: label,
      'aria-label': count > 0 ? `${label} ${count}개` : label,
      'aria-current': on ? 'page' : null,
      onclick: go,
    },
    icon(name, 18),
    count > 0 && h('i'),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function railView() {
  const at = state.view;
  const go = (view) => () => {
    state.view = view;
    render();
  };
  const links = at === 'settings' && state.tab === '연결';
  return h(
    'nav',
    { class: 'rail', 'aria-label': '메뉴' },
    railButton('stack', '작업', at === 'job', go('job')),
    railButton('bell', '알림', at === 'notice', go('notice'), frameWaits()),
    (state.autos?.can || state.teach) &&
      railButton('clock', '자동화', at === 'autos', () => autoOpen()),
    railButton('list', '할 일', at === 'todos', go('todos'), frameTodos()),
    railButton('plug', '연결', links, () => settingsOpen('연결')),
    railButton('gear', '설정', at === 'settings' && !links, () => settingsOpen('권한')),
  );
}

/** 창 위의 줄: 이름과 왼쪽 목록 접기 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const topView = () =>
  h(
    'div',
    { class: 'top-l' },
    look.left && h('b', null, 'Moida'),
    iconButton('sidel', look.left ? '목록 접기' : '목록 펴기', () => lookSet({ left: !look.left })),
  );

function framePage(title, kids) {
  return [
    h('div', { class: 'tabs-bar' }, h('h1', null, title)),
    h('div', { class: 'body page', 'data-keep': title }, kids),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function noticeView() {
  const jobs = jobAll().filter(jobWaits);
  const rows = [
    waitCards(),
    askCards(),
    heldCards(),
    jobs.length > 0 && h('div', { class: 'lab' }, '답을 기다리는 작업'),
    jobs.map((i) =>
      workRow(
        i.title,
        i.ask ?? jobNow(i)[1],
        setupButton('열기', () => tabOpen(i.chatId, i.kind), true),
      ),
    ),
    answerCards(),
  ]
    .flat(Infinity)
    .filter(Boolean);
  return framePage(
    '알림',
    rows.length > 0 ? rows : h('div', { class: 'empty' }, '기다리는 것이 없어요'),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const todoView = () =>
  framePage('할 일', todoSection() ?? h('div', { class: 'empty' }, '모인 할 일이 없어요'));

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function footView(confirm) {
  const [dot, line] = statusLine(confirm);
  const runs = jobAll().filter(jobRuns).length;
  const waits = jobAll().filter(jobWaits).length;
  const counts = [runs > 0 && `일하는 중 ${runs}`, waits > 0 && `답을 기다림 ${waits}`];
  return h(
    'footer',
    { class: 'bar-b' },
    h(
      'span',
      { role: 'status' },
      jobDot(dot),
      h('b', null, state.status?.name ?? 'Moida'),
      ` ${line}`,
    ),
    toolChips(),
    h('span', { class: 'end' }, counts.filter(Boolean).join(' · ')),
    h(
      'button',
      { type: 'button', disabled: !state.status?.web, onclick: () => openWeb() },
      '웹 콘솔',
      icon('out', 12),
    ),
  );
}
