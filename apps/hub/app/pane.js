// 대화 옆의 둘째 칸 (docs/허브.md 8d장): 코드 작업이면 바뀐 줄과 연 파일, 데스크톱 작업이면 지금 화면. app.js보다 먼저 읽힌다
const PANE_NARROW = window.matchMedia('(max-width: 900px)');
const paneNarrow = () => PANE_NARROW.matches;
PANE_NARROW.addEventListener('change', () => render());

/** 보일 것이 있는 작업인가 */
const paneCan = () =>
  state.on.chatId !== null && (state.on.kind === 'desktop' || Boolean(jobItem()?.place));

function paneShow(what) {
  Object.assign(state.on, { show: what, pane: true });
  state.front = 'pane';
  render();
}

function paneFile(path) {
  if (!state.on.files.includes(path)) state.on.files.push(path);
  paneShow(path);
}

/** 바뀐 줄에서 그 파일로 */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function paneDiff(path) {
  codeBook(state.on.chatId).open.set(path, true);
  paneShow('diff');
  document.querySelector(`.df[data-path="${CSS.escape(path)}"]`)?.scrollIntoView();
}

const PANE_SEAT = {
  right: '왼쪽 창은 계속 쓰셔도 돼요',
  left: '오른쪽 창은 계속 쓰셔도 돼요',
  second: '첫째 모니터는 계속 쓰셔도 돼요',
};

function paneScreen() {
  const { run } = state;
  return [
    h(
      'div',
      { class: 'pane-h' },
      h('span', null, run?.goal ?? '쉬는 중'),
      run && h('span', null, PANE_SEAT[state.seat?.side] ?? ''),
    ),
    h(
      'div',
      { class: 'pane-b screen', 'data-keep': 'screen' },
      image(run?.shot, '하는 중인 화면') ??
        h(
          'div',
          { class: 'empty pad' },
          run ? '화면을 불러오는 중…' : '지금 화면을 쓰는 일이 없어요',
        ),
    ),
  ];
}

function paneTabs(tab) {
  if (tab.kind === 'desktop')
    return tabButton({ on: true, title: '지금 화면', mark: icon('desktop', 14), pick: () => {} });
  const at = tab.show === SHOTS || tab.files.includes(tab.show) ? tab.show : 'diff';
  return [
    tabButton({
      on: at === 'diff',
      title: '바뀐 줄',
      mark: icon('branch', 14),
      pick: () => paneShow('diff'),
    }),
    tabButton({
      on: at === SHOTS,
      title: '화면',
      mark: icon('desktop', 14),
      pick: () => paneShow(SHOTS),
    }),
    tab.files.map((path) =>
      tabButton({
        on: at === path,
        title: folderName(path),
        mark: icon('doc', 14),
        pick: () => paneShow(path),
        close: () => {
          tab.files.splice(tab.files.indexOf(path), 1);
          if (at === path) tab.show = tab.files.at(-1) ?? 'diff';
          render();
        },
      }),
    ),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function paneView() {
  const tab = state.on;
  if (!paneCan() || !tab.pane) return null;
  const file = tab.files.includes(tab.show) ? tab.show : null;
  const code = () => (file ? codeRead(file) : tab.show === SHOTS ? shotsView() : codeDiffs());
  return h(
    'section',
    { class: 'pane', 'aria-label': tab.kind === 'code' ? '코드' : '화면' },
    h(
      'div',
      { class: 'tabs-bar' },
      paneNarrow() &&
        iconButton('chat', '대화로', () => {
          state.front = 'talk';
          render();
        }),
      h('nav', { class: 'tabs-l', 'aria-label': '옆 칸' }, paneTabs(tab)),
      tab.kind === 'code' &&
        iconButton('plus', '파일 찾기', () => {
          tab.side = 'files';
          lookSet({ right: true });
          sideFinding?.focus();
        }),
    ),
    tab.kind === 'desktop' ? paneScreen() : code(),
  );
}
