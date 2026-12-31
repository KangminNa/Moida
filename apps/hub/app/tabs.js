// 열어 둔 작업들의 탭 (docs/허브.md 8d장). 탭 하나 = {kind, chatId, files, show, pane, side}이고 chatId가 null이면 새 작업이다.
// 새 작업은 종류를 고르지 않는다 (5d-11장): 시작할 때는 화면 일이고, 폴더가 붙으면 목록의 kind를 따라 코드 일이 된다.
// core는 지금 보는 작업 하나의 대화만 보낸다(job). app.js보다 먼저 읽힌다
const tabNew = (kind, chatId = null) => ({
  kind,
  chatId,
  /** 둘째 칸: 연 파일들 · 보고 있는 것(diff · screen · 파일) · 펴 두었나 */
  files: [],
  show: null,
  pane: true,
  /** 바뀐 줄 · 화면 탭에서 보는 후보의 일 */
  rival: null,
  /** 오른쪽 칸에서 고른 것. null이면 종류의 처음 것 */
  side: null,
  /** 화면과 코드 탭에서 고른 위의 화면 · 아래의 파일 */
  top: null,
  both: null,
});

/** 닫은 작업. 그 작업의 늦은 소식이 새 작업 탭을 차지하지 않게 */
const tabClosed = new Set();

function tabTitle(tab) {
  const item = jobAll().find((i) => i.chatId === tab.chatId);
  if (item) return item.title;
  if (tab.chatId === null) return '새 작업';
  const first = tab === state.on ? state.job?.lines?.find((l) => l.kind === 'me')?.text : '';
  return first?.split('\n')[0].slice(0, 60) || '작업';
}

/** 작업을 연다. null이면 새 작업. 쓰던 글은 작업마다 둔다 */
function tabOpen(chatId, kind = 'desktop') {
  let tab = state.tabs.find((t) => t.chatId === chatId);
  talkKeep();
  tabClosed.delete(chatId);
  if (!tab) {
    tab = tabNew(kind, chatId);
    // 아무것도 쓰지 않은 새 작업 탭은 그 자리에 연다
    const spare = state.on.chatId === null && !talkField().value.trim() && talkPhotos.length === 0;
    if (spare) state.tabs.splice(state.tabs.indexOf(state.on), 1, tab);
    else state.tabs.push(tab);
  }
  tabShow(tab);
  if (!chatId) talkInput?.focus();
}

/** 새 작업. 폴더를 고르지 않았으면 필요할 때 Moda가 고른다 */
function tabFresh(folder = null) {
  PLACE.folder = folder;
  tabOpen(null);
}

function tabShow(tab) {
  state.view = 'job';
  state.front = 'talk';
  state.on = tab;
  state.kind = tab.kind;
  state.follow = true;
  // 이 작업의 대화가 올 때까지 앞 작업의 것을 보이지 않는다
  if (state.job?.chatId !== tab.chatId)
    state.job = tab.chatId && { chatId: tab.chatId, state: 'idle', lines: [], error: null };
  send({ type: 'job', do: 'open', ...(tab.chatId ? { chatId: tab.chatId } : {}) });
  tuneFresh();
  talkRestore(tab.chatId);
  render();
}

function tabClose(tab) {
  const at = state.tabs.indexOf(tab);
  talkKeep();
  state.tabs.splice(at, 1);
  if (tab.chatId) {
    tabClosed.add(tab.chatId);
    codeForget(tab.chatId);
    SHIPS.delete(tab.chatId);
  }
  if (state.tabs.length === 0) {
    PLACE.folder = null;
    state.tabs.push(tabNew('desktop'));
  }
  if (tab === state.on) tabShow(state.tabs[Math.min(at, state.tabs.length - 1)]);
  else render();
}

/** core가 보낸 대화. 지금 보는 탭의 것이면 true. 막 시작한 작업은 보고 있던 새 작업 탭이 그 작업이 된다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function tabTake({ chatId }) {
  const { on, tabs } = state;
  const known = tabClosed.has(chatId) || tabs.some((t) => t.chatId === chatId);
  if (on.chatId === null && chatId && !known) {
    on.chatId = chatId;
    on.kind = PLACE.folder ? 'code' : 'desktop';
    rivalReset();
    tabSync();
  }
  return on.chatId === (chatId ?? null);
}

/** 목록을 받으면 탭의 종류를 맞춘다 */
function tabSync() {
  for (const tab of state.tabs) {
    const item = tab.chatId && jobAll().find((i) => i.chatId === tab.chatId);
    if (item) tab.kind = item.kind;
  }
  state.kind = state.on.kind;
}

/** 탭 하나: 고르는 단추와 닫는 단추 */
function tabButton({ on, title, mark, pick, close }) {
  return h(
    'div',
    { class: on ? 'tab-i on' : 'tab-i' },
    h(
      'button',
      { type: 'button', title, 'aria-current': on ? 'true' : null, onclick: pick },
      mark,
      h('span', null, title),
    ),
    close &&
      h(
        'button',
        { class: 'ib s', type: 'button', 'aria-label': `${title} 닫기`, onclick: close },
        icon('x', 13),
      ),
  );
}

const iconButton = (name, label, onclick, more = {}) =>
  h(
    'button',
    { class: 'ib', type: 'button', 'aria-label': label, title: label, onclick, ...more },
    icon(name, 16),
  );

function tabMark(tab) {
  const item = jobAll().find((i) => i.chatId === tab.chatId);
  if (item && (jobRuns(item) || jobWaits(item))) return OdPixel.face(0.8);
  if (tab.chatId === null) return icon('plus', 14);
  return icon(tab.kind === 'code' ? 'branch' : 'desktop', 14);
}

/** 대화 칸의 탭 줄 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function tabBar() {
  const { chatId, pane } = state.on;
  const now = state.job?.state;
  const live = chatId && (now === 'working' || now === 'question' || now === 'approval');
  return h(
    'div',
    { class: 'tabs-bar' },
    h(
      'nav',
      { class: 'tabs-l', 'aria-label': '연 작업' },
      state.tabs.map((tab) =>
        tabButton({
          on: tab === state.on,
          title: tabTitle(tab),
          mark: tabMark(tab),
          pick: () => tab !== state.on && tabShow(tab),
          close: () => tabClose(tab),
        }),
      ),
    ),
    iconButton('plus', '새 탭', () => tabFresh()),
    h(
      'div',
      { class: 'tabs-r' },
      live && iconButton('stop', '멈춤', () => send({ type: 'workStop', chatId })),
      chatId && iconButton('out', '웹에서 보기', () => openWeb(chatId)),
      paneCan() &&
        iconButton(
          'split',
          pane ? '옆 칸 접기' : '옆 칸 펴기',
          () => {
            // 좁은 창에서는 옆 칸이 대화 자리에 보인다
            if (paneNarrow()) {
              state.on.pane = true;
              state.front = 'pane';
            } else state.on.pane = !pane;
            render();
          },
          { 'aria-pressed': pane ? 'true' : 'false' },
        ),
      !lookRight() && iconButton('sider', '오른쪽 칸 펴기', () => lookSet({ right: true })),
    ),
  );
}
