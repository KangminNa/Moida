// 화면과 코드를 오가는 작업 (docs/허브.md 5d-11장): 오른쪽 칸의 "이 작업의 순서" · "쓰는 곳", 대화 줄 앞의 화면 · 코드 표시,
// 둘째 칸의 "화면과 코드" 탭. core의 trail{chatId, steps[{where, what, note, state, at}], apps, shot}를 그린다. app.js보다 먼저 읽힌다
const TRAIL_STATE = { now: '하는 중', done: '끝남', fail: '하지 못함' };
/** 처음에 보이는 걸음 수 */
const TRAIL_SHOWN = 8;
/** 서버의 시계와 어긋나도 그 줄의 걸음을 찾게 */
const TRAIL_SLACK = 3_000;
const trailMore = new Set();

/** 지금 보는 작업의 것만 */
const trailNow = () => (state.trail?.chatId === state.on.chatId ? state.trail : null);
/** 폴더 없이 하는 일에서는 코드라고 하지 않는다 */
const trailName = (where) =>
  where === 'screen'
    ? ['desktop', '화면']
    : jobItem()?.place
      ? ['code', '코드']
      : ['files', '파일'];

/** 대화의 한 일 줄 앞에: 그때 어디서 일하고 있었나 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function trailMark(at) {
  const when = Date.parse(at) + TRAIL_SLACK;
  const step = trailNow()?.steps.findLast((s) => Date.parse(s.at) <= when);
  if (!step) return null;
  const [mark, name] = trailName(step.where);
  return h('span', { class: 'did-at' }, icon(mark, 13), name);
}

function trailRow(mark, what, note, look = '') {
  return h(
    'div',
    { class: `trail-i ${look}` },
    icon(mark, 15),
    h('span', null, h('b', { title: what }, what), note && h('small', null, note)),
  );
}

/** 오른쪽 칸: 화면과 코드를 오간 순서 */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function trailSide() {
  const t = trailNow();
  if (!t?.steps.length) return null;
  const all = trailMore.has(t.chatId) || t.steps.length <= TRAIL_SHOWN;
  const steps = all ? t.steps : t.steps.slice(-TRAIL_SHOWN);
  return h(
    'section',
    { class: 'trail', 'aria-label': '이 작업의 순서' },
    sideHead('이 작업의 순서'),
    !all &&
      h(
        'button',
        {
          class: 'text more',
          type: 'button',
          onclick: () => {
            trailMore.add(t.chatId);
            render();
          },
        },
        `앞의 ${t.steps.length - steps.length}개 더 보기`,
      ),
    steps.map((s) =>
      trailRow(
        trailName(s.where)[0],
        s.what,
        [s.note, TRAIL_STATE[s.state]].filter(Boolean).join(' · '),
        s.state,
      ),
    ),
    steps.at(-1).state === 'now' && steps.at(-1).where === 'screen' && trailPlan(),
  );
}

const PLAN_STATE = { done: '끝남', now: '하는 중', next: '남음', fail: '하지 못함' };

/** 한 번에 이어서 할 동작들. 하나뿐이면 걸음의 이름으로 충분하다 */
function trailPlan() {
  const { run } = state;
  const acts = run?.chatId === state.on.chatId ? (run.acts ?? []) : [];
  if (acts.length < 2) return null;
  return h(
    'div',
    { class: 'trail-p' },
    h('small', null, `이어서 할 동작 ${acts.length}개`),
    h(
      'ol',
      null,
      acts.map((a) =>
        h(
          'li',
          { class: a.state },
          h(
            'i',
            { role: 'img', 'aria-label': PLAN_STATE[a.state] },
            a.state === 'done' ? icon('check', 13) : a.state === 'fail' ? icon('x', 13) : null,
          ),
          h('span', { title: a.label }, a.label),
        ),
      ),
    ),
  );
}

/** 이 작업이 쓴 앱과 거기서 할 수 있는 것 */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function trailApps() {
  const apps = trailNow()?.apps ?? [];
  const write = (app) =>
    app === '개발 화면' ||
    allowed('desktop').some((g) => !g.target || g.target.toLowerCase().includes(app.toLowerCase()));
  return apps.map((app) => trailRow('desktop', app, write(app) ? '보기 · 누르기' : '보기만'));
}

/** 이 작업이 지금 쓰는 화면이나, 쉬는 중이면 마지막으로 본 화면 */
function trailScreen() {
  const { run } = state;
  const own = run && run.where === 'screen' && run.chatId === state.on.chatId;
  const shot = (own && run.shot) || trailNow()?.shot || null;
  return own || shot ? { run: own ? run : null, shot } : null;
}

/** "화면과 코드"부터 보일 작업인가 */
// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
const bothFirst = () => trailScreen() !== null || liveFirst();

/** 위에 보일 것: 컴퓨터의 화면이나 개발 서버의 화면. 고르지 않으면 지금 쓰는 쪽 */
function bothAt() {
  const screen = trailScreen();
  const v = liveNow();
  const page = Boolean(v?.ready || v?.problems.length);
  if (!screen || !page) return { at: screen ? 'screen' : 'page', two: false };
  return { at: state.on.top ?? (screen.run ? 'screen' : 'page'), two: true };
}

/** 두 화면이 다 있을 때만 고르는 단추 */
// biome-ignore lint/correctness/noUnusedVariables: live.js도 부른다
function bothPick() {
  const { at, two } = bothAt();
  if (!two) return null;
  const pick = (key, name) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': at === key ? 'true' : 'false',
        onclick: () => {
          state.on.top = key;
          render();
        },
      },
      name,
    );
  return h(
    'div',
    { class: 'live-z', role: 'group', 'aria-label': '볼 화면' },
    pick('screen', '지금 화면'),
    pick('page', '개발 화면'),
  );
}

/** 아래: 이 작업에서 바뀐 줄. 바뀐 것이 없으면 null */
// biome-ignore lint/correctness/noUnusedVariables: live.js도 부른다
function bothCode() {
  const files = (codeSee('changes').value?.files ?? []).filter((f) => !f.secret);
  const f = files.find((x) => x.path === state.on.both) ?? files[0];
  if (!f) return null;
  return h(
    'section',
    { class: 'live-c', 'aria-label': '코드' },
    h(
      'div',
      { class: 'pane-h' },
      icon('code', 15),
      files.length > 1
        ? h(
            'select',
            {
              class: 'shot-p both-f',
              'aria-label': '볼 파일',
              onchange: (e) => {
                state.on.both = e.target.value;
                render();
              },
            },
            files.map((x) => h('option', { value: x.path, selected: x === f }, x.path)),
          )
        : h('b', { title: f.path }, f.path),
      codeCount(f),
      f.kind !== 'deleted' && iconButton('doc', '파일 열기', () => paneFile(f.path)),
    ),
    h(
      'div',
      { class: 'pane-b', 'data-keep': `both-${state.on.chatId}-${f.path}` },
      codeDiffBody(f.path, codeSee('lines', f.path)),
    ),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
function bothView() {
  if (bothAt().at === 'page') return liveView();
  const { run, shot } = trailScreen();
  const below = bothCode();
  return [
    h(
      'div',
      { class: 'pane-h' },
      icon('desktop', 15),
      h('b', { class: 'both-t' }, run ? '지금 화면' : '마지막으로 본 화면'),
      run && h('span', null, PANE_SEAT[state.seat?.side] ?? ''),
      bothPick(),
    ),
    h(
      'div',
      { class: below ? 'live-g two' : 'live-g' },
      h(
        'div',
        { class: 'both-s' },
        image(shot, run ? '하는 중인 화면' : '마지막으로 본 화면') ??
          h('div', { class: 'empty pad' }, '화면을 불러오는 중…'),
      ),
      below,
    ),
  ];
}
