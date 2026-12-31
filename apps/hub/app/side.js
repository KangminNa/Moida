// 앱 화면의 오른쪽 칸 (docs/허브.md 8d장): 파일 · 브랜치 · 한 동작 · 화면. app.js보다 먼저 읽힌다
const SIDES = [
  ['files', 'docs', '파일'],
  ['branch', 'branch', '브랜치'],
  ['acts', 'checks', '한 동작'],
  ['screen', 'desktop', '화면'],
];
let sideFinding = null;

const sideNote = (text, bad = false) =>
  h('div', { class: bad ? 'note bad' : 'note', role: bad ? 'alert' : null }, text);
const sideHead = (name, count = null) =>
  h('h3', null, name, count !== null && h('span', null, String(count)));

/** 새 작업이면 맡길 수 있는 폴더 */
function sideFolders() {
  const folders = placeFolders();
  return [
    sideHead('맡길 수 있는 폴더', folders.length),
    folders.map((f) =>
      h(
        'div',
        { class: 'fact' },
        h('b', { title: f }, folderName(f)),
        h('span', null, placeRuns(f) ? '파일 · 명령 실행' : '파일만'),
      ),
    ),
    folders.length === 0 && h('div', { class: 'empty' }, '폴더를 고르면 여기에 보여요'),
  ];
}

function sideFind() {
  sideFinding ??= h('input', {
    type: 'search',
    placeholder: '파일 찾기',
    'aria-label': '파일 찾기',
    spellcheck: 'false',
    maxlength: 200,
    oninput: () => {
      clearTimeout(sideFinding.wait);
      sideFinding.wait = setTimeout(render, 200);
    },
  });
  return h('label', { class: 'find' }, icon('search', 14), sideFinding);
}

/** 다시 그려도 커서를 지킬 칸인가 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const sideTyping = (el) => el !== null && (el === sideFinding || shipTyping(el));

function sideEntry(e, deep, whole = false) {
  const book = codeBook();
  const dir = e.type === 'dir';
  const open = dir && book.dirs.has(e.path);
  const name = folderName(e.path);
  return [
    h(
      'button',
      {
        class: 'tree',
        type: 'button',
        style: `padding-left:${6 + deep * 14}px`,
        title: e.path,
        disabled: !dir && (e.type !== 'file' || e.secret),
        'aria-expanded': dir ? (open ? 'true' : 'false') : null,
        onclick: () => {
          if (!dir) return paneFile(e.path);
          if (open) book.dirs.delete(e.path);
          else book.dirs.add(e.path);
          render();
        },
      },
      icon(dir ? (open ? 'down' : 'right') : 'doc', 14),
      h('span', null, name),
      whole && e.path !== name && h('small', null, e.path.slice(0, -name.length - 1)),
    ),
    open && sideTree(e.path, deep + 1),
  ];
}

function sideTree(path, deep = 0) {
  const { value, why } = codeSee('tree', path);
  if (why) return sideNote(why, true);
  if (!value) return h('div', { class: 'empty' }, '불러오는 중…');
  return [
    value.entries.map((e) => sideEntry(e, deep)),
    value.entries.length === 0 && h('div', { class: 'empty' }, '빈 폴더예요'),
    value.more && h('div', { class: 'empty' }, '많아서 앞부분만 보여요'),
  ];
}

function sideFiles() {
  const { chatId } = state.on;
  const place = jobItem()?.place;
  if (!chatId) return sideFolders();
  if (!place) return sideNone();
  const text = sideFinding?.value.trim() ?? '';
  const found = text ? codeSee('find', text) : null;
  return [
    h(
      'div',
      { class: 'row-h' },
      h('b', { title: place.copy ?? place.dir }, folderName(place.dir)),
      setupButton('폴더 열기', () => send({ type: 'job', do: 'folder', chatId })),
    ),
    sideFind(),
    !found
      ? sideTree('')
      : found.why
        ? sideNote(found.why, true)
        : found.value
          ? found.value.entries.length > 0
            ? found.value.entries.map((e) => sideEntry(e, 0, true))
            : h('div', { class: 'empty' }, '찾는 파일이 없어요')
          : h('div', { class: 'empty' }, '찾는 중…'),
  ];
}

const sideNone = () =>
  h('div', { class: 'empty' }, '폴더 없이 하는 일이에요. 코드를 고쳐야 하면 Moda가 폴더를 골라요');

const SIDE_KIND = { added: ['A', '새 파일'], modified: ['M', '고침'], deleted: ['D', '지움'] };

function sideChange(f) {
  const [letter, what] = SIDE_KIND[f.kind];
  const name = folderName(f.path);
  const who = overlapWho(f.path);
  const check = shipCheck(f);
  const row = h(
    'button',
    { class: 'tree', type: 'button', title: f.path, onclick: () => paneDiff(f.path) },
    !check && icon('doc', 14),
    h('span', null, name),
    who
      ? h('small', { class: 'overlap-n' }, who)
      : h(
          'small',
          null,
          f.secret ? '비밀 파일이라 커밋에서 빼요' : f.path.slice(0, -name.length - 1),
        ),
    codeCount(f),
    h('b', { class: `k ${f.kind}`, title: what }, letter),
  );
  return check ? h('div', { class: 'ship-f' }, check, row) : row;
}

function sideBranch() {
  const { chatId } = state.on;
  const place = jobItem()?.place;
  if (!chatId) return sideFolders();
  if (!place) return [trailSide(), sideNone()];
  const { value, why } = codeSee('changes');
  const files = shipFiles(value?.files ?? []);
  const sum = (key) => files.reduce((n, f) => n + (f[key] ?? 0), 0);
  const { commits } = value ?? {};
  return [
    liveSide(),
    trailSide(),
    sideHead('쓰는 곳'),
    h(
      'div',
      { class: 'row-h' },
      icon('branch', 14),
      h('b', { class: 'mono' }, value?.branch ?? place.branch ?? folderName(place.dir)),
      codeCount({ plus: sum('plus'), minus: sum('minus') }),
    ),
    sideNote(
      place.copy
        ? `${folderName(place.dir)}의 사본 · 원본은 그대로예요`
        : `${folderName(place.dir)}의 파일을 바로 고쳐요`,
    ),
    trailApps(),
    why ? sideNote(why, true) : shipCard(),
    sideHead('바뀐 파일', value ? files.length : null),
    files.map(sideChange),
    value && files.length === 0 && h('div', { class: 'empty' }, '아직 없어요'),
    commits && [
      sideHead('커밋', commits.length),
      commits.map((s) => h('div', { class: 'cm', title: s }, s)),
      commits.length === 0 && h('div', { class: 'empty' }, '아직 없어요'),
    ],
  ];
}

function sideActs() {
  const rows = [procRows(), actRows()].filter(Boolean);
  return rows.length > 0
    ? rows
    : h('div', { class: 'empty' }, '오늘 이 컴퓨터에서 한 동작이 없어요');
}

/** 고르지 않았을 때: 폴더가 있으면 브랜치, 새 작업에서는 지금 쓰는 화면이 있을 때만 화면 */
function sideFirst() {
  if (state.on.chatId) return state.kind === 'code' ? 'branch' : 'screen';
  return state.run ? 'screen' : 'branch';
}

const SIDE_SEAT = {
  right: '화면 오른쪽',
  left: '화면 왼쪽',
  second: '둘째 모니터',
  off: '쓰지 않음',
};

function sideScreen() {
  const { run } = state;
  const seat = SIDE_SEAT[state.seat?.side];
  const next = jobAll().filter((i) => i.queued);
  const apps = state.grants.filter((g) => g.hand === 'desktop' && !g.localOff);
  return [
    run ? runSteps(run) : h('div', { class: 'empty' }, '지금 화면을 쓰는 일이 없어요'),
    run &&
      h(
        'button',
        {
          class: 'btn accent',
          type: 'button',
          onclick: () => send({ type: 'stop', scriptId: run.scriptId }),
        },
        icon('stop', 15, 2),
        '이 컴퓨터에서 손 떼기',
      ),
    trailSide(),
    seat &&
      h(
        'div',
        { class: 'fact seat-at' },
        h('b', null, `Moda 자리 · ${seat}`),
        setupButton('바꾸기', () => settingsOpen('권한')),
      ),
    next.length > 0 && [
      sideHead('다음 차례', next.length),
      next.map((i) => h('div', { class: 'cm', title: i.title }, i.title)),
    ],
    sideHead('써도 되는 앱', apps.length),
    apps.map((g) =>
      h(
        'div',
        { class: 'fact' },
        h('b', null, g.target || '모든 앱'),
        h('span', null, g.mode === 'write' ? '보기 · 누르기' : '보기만'),
      ),
    ),
    apps.length === 0 &&
      h(
        'div',
        { class: 'fact' },
        h('span', null, '아직 없어요'),
        setupButton('허용', () => send({ type: 'setup', do: 'desktop' })),
      ),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function sideView() {
  const views = { files: sideFiles, branch: sideBranch, acts: sideActs, screen: sideScreen };
  const at = state.on.side ?? sideFirst();
  return h(
    'aside',
    { class: 'r', 'aria-label': '작업의 자리' },
    h(
      'div',
      { class: 'tabs-bar' },
      SIDES.map(([key, mark, label]) =>
        iconButton(
          mark,
          label,
          () => {
            state.on.side = key;
            render();
          },
          { 'aria-pressed': at === key ? 'true' : 'false' },
        ),
      ),
      h(
        'div',
        { class: 'tabs-r' },
        iconButton('sider', '오른쪽 칸 접기', () => lookSet({ right: false })),
      ),
    ),
    h('div', { class: 'side', 'data-keep': `side-${at}-${state.on.chatId}` }, views[at]()),
  );
}
