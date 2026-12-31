// 대화 옆의 둘째 칸 (docs/허브.md 8d장): 폴더가 있으면 화면과 코드 · 바뀐 줄 · 연 파일, 폴더 없이 하면 지금 화면. app.js보다 먼저 읽힌다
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
  codeBook().open.set(path, true);
  paneShow('diff');
  document.querySelector(`.df[data-path="${CSS.escape(path)}"]`)?.scrollIntoView();
}

const PANE_SEAT = {
  right: '왼쪽 창은 계속 쓰셔도 돼요',
  left: '오른쪽 창은 계속 쓰셔도 돼요',
  second: '첫째 모니터는 계속 쓰셔도 돼요',
};

function paneScreen() {
  const other = state.run?.chatId && state.run.chatId !== state.on.chatId;
  const run = other ? null : state.run;
  const last = run ? null : trailScreen()?.shot;
  return [
    h(
      'div',
      { class: 'pane-h' },
      h('span', null, run?.goal ?? (last ? '마지막으로 본 화면' : '쉬는 중')),
      run && h('span', null, PANE_SEAT[state.seat?.side] ?? ''),
    ),
    h(
      'div',
      { class: 'pane-b screen', 'data-keep': 'screen' },
      image(run?.shot ?? last, run ? '하는 중인 화면' : '마지막으로 본 화면') ??
        h(
          'div',
          { class: 'empty pad' },
          run ? '화면을 불러오는 중…' : '지금 화면을 쓰는 일이 없어요',
        ),
    ),
  ];
}

/** 보고 있는 탭. 후보를 맡긴 작업이면 비교부터, 화면을 쓰고 있으면 화면과 코드부터 */
function paneAt(tab) {
  if ([SHOTS, LIVE].includes(tab.show) || tab.files.includes(tab.show)) return tab.show;
  if (rivalCan() && (tab.show === null || tab.show === RIVALS)) return RIVALS;
  return tab.show === null && bothFirst() ? LIVE : 'diff';
}

function paneTabs(tab) {
  if (tab.kind === 'desktop')
    return tabButton({ on: true, title: '지금 화면', mark: icon('desktop', 14), pick: () => {} });
  const at = paneAt(tab);
  return [
    rivalCan() &&
      tabButton({
        on: at === RIVALS,
        title: '비교',
        mark: icon('split', 14),
        pick: () => paneShow(RIVALS),
      }),
    tabButton({
      on: at === LIVE,
      title: '화면과 코드',
      mark: icon('browser', 14),
      pick: () => paneShow(LIVE),
    }),
    tabButton({
      on: at === 'diff',
      title: '바뀐 줄',
      mark: icon('branch', 14),
      pick: () => paneShow('diff'),
    }),
    tabButton({
      on: at === SHOTS,
      title: '전후 사진',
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
  const at = paneAt(tab);
  const views = { diff: codeDiffs, [LIVE]: bothView, [SHOTS]: shotsView, [RIVALS]: rivalsView };
  const code = () => (views[at] ? views[at]() : codeRead(at));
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
