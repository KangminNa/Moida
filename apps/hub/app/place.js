// 새 작업을 어디서 할까 (docs/허브.md 5d-2 · 5d-11장): 고르지 않으면 화면에서 시작하고, 코드가 필요해지면 Moda가 폴더를 고른다.
// 폴더를 고르면 처음부터 그 폴더나 사본에서 한다. 입력 칸 아래의 칩이다. app.js보다 먼저 읽힌다.
// 폴더는 파일 쓰기를 준 것만 고른다. 새 폴더는 처음 준비와 같은 고르기 창(setup folder)으로 파일 · 명령 실행을 함께 허용한다
const PLACE = {
  /** 사람이 고른 폴더. null이면 필요할 때 Moda가 고른다 */
  folder: null,
  /** 저장소면 사본에서 (바꾸지 않으면 사본) */
  copy: true,
  /** 폴더 → 사본에서 할 수 있나 (true · false · null). 묻는 중이면 없음 */
  can: new Map(),
  /** 폴더 고르기 창을 연 때의 폴더들 */
  before: null,
};

const placeFolders = () => [
  ...new Set(
    allowed('files')
      .map((g) => g.target)
      .filter(Boolean),
  ),
];

const placeUnder = (path, root) =>
  !root || path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`);
/** 이 폴더에서 명령을 돌릴 수 있나 */
const placeRuns = (folder) => allowed('shell').some((g) => placeUnder(folder, g.target));

/** 고른 폴더. 고르지 않았거나 허용이 꺼졌으면 null */
function placeFolder() {
  const folders = placeFolders();
  if (PLACE.before) {
    const added = folders.find((f) => !PLACE.before.includes(f));
    if (added) [PLACE.folder, PLACE.before] = [added, null];
  }
  if (!folders.includes(PLACE.folder)) PLACE.folder = null;
  const { folder } = PLACE;
  if (folder && !PLACE.can.has(folder)) {
    PLACE.can.set(folder, undefined);
    send({ type: 'job', do: 'look', folder });
  }
  return folder;
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function placeTake(msg) {
  PLACE.can.set(msg.folder, msg.copy);
}

/** 권한 · 멈춤이 바뀌면 다시 묻는다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
const placeStale = () => PLACE.can.clear();

function placePick() {
  PLACE.before = placeFolders();
  send({ type: 'setup', do: 'folder' });
}

/** 새 작업에 실어 보내는 자리 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function placeWish() {
  const folder = placeFolder();
  if (!folder) return { kind: 'desktop' };
  const copy = PLACE.copy && PLACE.can.get(folder) === true;
  return { kind: 'code', folder, copy, ...rivalWish() };
}

// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
const placeReady = () => placeFolder() === null || rivalReady();

/** 고르기 칸의 마지막 줄. 폴더의 이름과 겹치지 않는다 */
const PLACE_OTHER = '?';

const placeChip = (label, title, onclick) =>
  h('button', { class: 'pick-chip', type: 'button', title, onclick }, label);

function placeNew() {
  const folder = placeFolder();
  const busy = state.claude?.first?.busy;
  if (placeFolders().length === 0) {
    const b = placeChip(busy ? '고르는 중…' : '폴더 고르기', '작업할 폴더', placePick);
    b.disabled = Boolean(busy);
    return [b, placeChip('GitHub에서 가져오기', '저장소를 골라 가져와요', addOpen)];
  }
  const can = folder ? PLACE.can.get(folder) : null;
  const select = h(
    'select',
    {
      class: 'pick-chip',
      'aria-label': '작업할 폴더',
      title: folder ?? '코드를 고쳐야 하면 Moda가 허용한 폴더에서 골라요',
      onchange: (e) => {
        if (e.target.value === PLACE_OTHER) placePick();
        else PLACE.folder = e.target.value || null;
        render();
      },
    },
    h('option', { value: '', selected: !folder }, '폴더는 필요하면 Moda가 골라요'),
    placeFolders().map((f) => h('option', { value: f, selected: f === folder }, folderName(f))),
    h('option', { value: PLACE_OTHER }, '다른 폴더 고르기…'),
  );
  if (!folder) return [select];
  return [
    select,
    can === true &&
      !RIVAL.rows &&
      h(
        'button',
        {
          class: 'pick-chip',
          type: 'button',
          'aria-pressed': PLACE.copy ? 'true' : 'false',
          title: PLACE.copy
            ? '원본 폴더는 그대로 두고 저장소의 사본에서 해요'
            : '이 폴더의 파일을 바로 고쳐요',
          onclick: () => {
            PLACE.copy = !PLACE.copy;
            render();
          },
        },
        PLACE.copy ? '사본에서' : '이 폴더에서 바로',
      ),
    can !== null && rivalChip(),
    can === false && !RIVAL.rows && h('span', { class: 'pick-note' }, '이 폴더에서 바로 해요'),
    can === null && h('span', { class: 'pick-note bad' }, '볼 수 없는 폴더예요'),
  ];
}

/** 입력 칸 아래의 칩들. 이미 시작한 작업이면 어디서 하는지 보이기만 한다 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function placeChips() {
  if (state.on.chatId) {
    const p = jobItem()?.place;
    if (!p) return [];
    return [
      h('span', { class: 'pick-note', title: p.dir }, folderName(p.dir)),
      p.copy && h('span', { class: 'pick-note' }, '사본에서'),
    ];
  }
  return placeNew();
}

/** 시작하기 전에 알릴 것 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function placeNote() {
  if (state.on.chatId) return null;
  const folder = placeFolder();
  const error = state.claude?.first?.error;
  if (PLACE.before && error) return h('div', { class: 'line bad', role: 'alert' }, error);
  if (!folder || placeRuns(folder)) return null;
  return h(
    'div',
    { class: 'line' },
    h('span', null, '파일만 허용한 폴더예요. 테스트 같은 명령을 돌리려면 셸도 허용해 주세요'),
    setupButton('웹에서 허용', () => openWeb()),
  );
}
