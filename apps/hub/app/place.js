// 새 작업을 어디서 할까 (docs/허브.md 5d-2장): 코드는 폴더와 사본, 데스크톱은 Moda 자리. 입력 칸 아래의 칩이다. app.js보다 먼저 읽힌다.
// 폴더는 파일 쓰기를 준 것만 고른다. 새 폴더는 처음 준비와 같은 고르기 창(setup folder)으로 파일 · 명령 실행을 함께 허용한다
const PLACE = {
  /** 고른 폴더 */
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

/** 고른 폴더. 없으면 마지막에 일한 폴더, 그것도 없으면 첫 폴더 */
function placeFolder() {
  const folders = placeFolders();
  if (PLACE.before) {
    const added = folders.find((f) => !PLACE.before.includes(f));
    if (added) [PLACE.folder, PLACE.before] = [added, null];
  }
  if (!folders.includes(PLACE.folder)) {
    const last = jobItems('code').find((i) => folders.includes(i.place?.dir));
    PLACE.folder = last?.place.dir ?? folders[0] ?? null;
  }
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
  if (state.kind === 'desktop') return { kind: 'desktop' };
  const folder = placeFolder();
  const copy = PLACE.copy && PLACE.can.get(folder) === true;
  return { kind: 'code', folder, copy, ...rivalWish() };
}

// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
const placeReady = () => state.kind === 'desktop' || (placeFolder() !== null && rivalReady());

const placeChip = (label, title, onclick) =>
  h('button', { class: 'pick-chip', type: 'button', title, onclick }, label);

function placeCode() {
  const folder = placeFolder();
  const busy = state.claude?.first?.busy;
  if (!folder) {
    const b = placeChip(busy ? '고르는 중…' : '폴더 고르기', '작업할 폴더', placePick);
    b.disabled = Boolean(busy);
    return [b, placeChip('GitHub에서 가져오기', '저장소를 골라 가져와요', addOpen)];
  }
  const can = PLACE.can.get(folder);
  const select = h(
    'select',
    {
      class: 'pick-chip',
      'aria-label': '작업할 폴더',
      title: folder,
      onchange: (e) => {
        if (e.target.value) PLACE.folder = e.target.value;
        else placePick();
        render();
      },
    },
    placeFolders().map((f) => h('option', { value: f, selected: f === folder }, folderName(f))),
    h('option', { value: '' }, '다른 폴더 고르기…'),
  );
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

const PLACE_SEAT = {
  right: '오른쪽 자리에서',
  left: '왼쪽 자리에서',
  second: '둘째 모니터에서',
  off: '자리 없이',
};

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
  if (state.kind === 'code') return placeCode();
  const seat = PLACE_SEAT[state.seat?.side];
  return [seat && placeChip(seat, 'Moda 자리 바꾸기', () => settingsOpen('권한'))];
}

/** 시작하기 전에 알릴 것 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function placeNote() {
  if (state.on.chatId || state.kind !== 'code') return null;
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
