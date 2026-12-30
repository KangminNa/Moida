// 앱 화면의 왼쪽 목록 (docs/허브.md 5d-2 · 8d장): 데스크톱 작업, 그 아래 프로젝트(폴더)마다 코드 작업. app.js보다 먼저 읽힌다.
// core의 works{items[{chatId, title, from, state, kind, place{dir, copy, branch}, queued, doing, progress, ask, at}]}를 그리고
// 연 작업은 job{do: 'open', chatId}로 알린다. 연 작업들의 탭은 tabs.js, 대화는 core의 job(talk.js가 그린다)
/** 끝난 작업을 처음에 보이는 만큼 */
const JOB_ENDED = 3;
const jobMore = new Set();
let jobFinding = null;

const jobAll = () => state.works?.items ?? [];
const jobItems = (kind = state.kind) => jobAll().filter((i) => i.kind === kind);
const jobWaits = (i) => i.state === 'approval' || i.state === 'asking';
const jobRuns = (i) => i.state === 'working' && !i.queued;
/** 지금 연 작업의 목록 줄. 막 시작해 목록에 아직 없으면 null */
const jobItem = () => jobAll().find((i) => i.chatId === state.on.chatId) ?? null;
/** 웹 · 다른 도구에서 연 작업은 여기서 보기 · 멈추기만 한다 (서버의 규칙) */
const jobAsks = () => jobItem()?.from !== 'web';
const folderName = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

function jobAgo(at) {
  const d = new Date(at);
  const min = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (Number.isNaN(min)) return '';
  if (min < 1) return '방금';
  if (min < 60) return `${min}분`;
  return min < 1440 ? `${Math.floor(min / 60)}시간` : `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 상태의 점과 한 줄 */
function jobNow(i) {
  if (jobWaits(i)) return ['ask', i.state === 'approval' ? '승인을 기다려요' : '답을 기다려요'];
  if (i.queued) return ['', '앞의 일이 끝나면 시작해요'];
  if (i.state === 'working')
    return [
      'spin',
      i.doing || (i.progress ? `${i.progress.done}/${i.progress.total}` : '일하는 중'),
    ];
  return i.state === 'failed' ? ['bad', '끝내지 못했어요'] : ['ok', '끝났어요'];
}

const jobDot = (kind) => h('i', { class: `dot ${kind}` });

function jobPress(i, kids, kind) {
  const on = state.view === 'job' && i.chatId === state.on.chatId;
  return h(
    'button',
    {
      class: `${kind}${on ? ' on' : ''}`,
      type: 'button',
      'aria-current': on ? 'true' : null,
      onclick: () => tabOpen(i.chatId, i.kind),
    },
    kids,
  );
}

function jobNote(i, note) {
  return h(
    'span',
    { class: 'job-n' },
    h('em', null, i.from === 'app' ? note : `${note} · ${WORK_FROM[i.from]}`),
    overlapCount((o) => o.chatId === i.chatId),
    h('time', null, jobAgo(i.at)),
  );
}

/** 데스크톱 작업 한 줄: 화면을 쓰는 작업에만 O.D의 얼굴 */
function jobDesk(i) {
  const [dot, note] = jobNow(i);
  const face = jobRuns(i) || jobWaits(i);
  return jobPress(
    i,
    [
      h('span', { class: 'av' }, face ? OdPixel.face(1) : icon('desktop', 17)),
      h('b', null, i.title),
      jobDot(dot),
      jobNote(i, note),
    ],
    'desk-job',
  );
}

/** 코드 작업 한 장: 제목 · 브랜치 · 지금 */
function jobCode(i) {
  const [dot, note] = jobNow(i);
  return jobPress(
    i,
    [
      h('span', { class: 'job-t' }, jobDot(dot), h('b', null, i.title)),
      i.place?.branch && h('span', { class: 'job-b' }, i.place.branch),
      jobNote(i, note),
    ],
    'code-job',
  );
}

/** 하는 일은 모두, 끝난 일은 앞의 몇 개만 */
function jobSome(key, items, row) {
  const live = items.filter((i) => jobWaits(i) || i.state === 'working');
  const ended = items.filter((i) => !live.includes(i));
  const all = jobMore.has(key) || jobFind() !== '';
  const rest = ended.length - JOB_ENDED;
  return [
    live.map(row),
    (all ? ended : ended.slice(0, JOB_ENDED)).map(row),
    !all &&
      rest > 0 &&
      h(
        'button',
        {
          class: 'text more',
          type: 'button',
          onclick: () => {
            jobMore.add(key);
            render();
          },
        },
        `지난 일 ${rest}개 더 보기`,
      ),
  ];
}

const jobFind = () => jobFinding?.value.trim().toLowerCase() ?? '';
const jobFits = (i) =>
  [i.title, i.place?.branch, i.place?.dir].some((s) => s?.toLowerCase().includes(jobFind()));

function jobSearch() {
  jobFinding ??= h('input', {
    type: 'search',
    placeholder: '작업 찾기',
    'aria-label': '작업 찾기',
    spellcheck: 'false',
    oninput: () => render(),
  });
  return h('label', { class: 'find' }, icon('search', 15), jobFinding);
}

/** 다시 그려도 커서를 지킬 칸인가 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const jobTyping = (el) => el !== null && el === jobFinding;

function jobHead(name, label, onclick) {
  return h(
    'div',
    { class: 'nav-h' },
    h('h2', null, name),
    h(
      'button',
      {
        class: 'ib',
        type: 'button',
        'aria-label': label,
        title: label,
        onclick,
      },
      icon('plus', 16),
    ),
  );
}

/** 프로젝트: 맡길 수 있는 폴더와, 작업 · 직접 연 세션이 있는 폴더 */
function jobProjects() {
  const groups = new Map();
  const group = (name, folder = null) => {
    if (!groups.has(name)) groups.set(name, { folder, items: [], own: [] });
    return groups.get(name);
  };
  for (const i of jobItems('code').filter(jobFits))
    group(i.place ? folderName(i.place.dir) : '폴더 없이').items.push(i);
  for (const s of directItems()) group(s.folder || '직접 연 세션').own.push(s);
  if (jobFind() === '') for (const f of placeFolders()) group(folderName(f), f).folder ??= f;
  return [...groups].map(([name, { folder, items, own }]) => [
    h(
      'div',
      { class: 'proj' },
      icon('files', 16),
      h('b', { title: folder ?? name }, name),
      folder &&
        h(
          'button',
          {
            class: 'ib',
            type: 'button',
            'aria-label': `${name}에서 새 작업`,
            title: `${name}에서 새 작업`,
            onclick: () => {
              PLACE.folder = folder;
              tabOpen(null, 'code');
            },
          },
          icon('plus', 15),
        ),
    ),
    jobSome(`code:${name}`, items, jobCode),
    own.map(directRow),
  ]);
}

/** 기다리는 말: 아직 없음 · 불러오는 중 */
function jobEmpty(text) {
  if (jobFind() !== '') return h('div', { class: 'empty' }, '찾는 작업이 없어요');
  const w = state.works;
  return h('div', { class: 'empty' }, w?.loaded || w?.error ? text : '불러오는 중…');
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function navView() {
  const desk = jobItems('desktop').filter(jobFits);
  const projects = jobProjects();
  const { error } = state.works ?? {};
  return h(
    'nav',
    { class: 'nav', 'data-keep': 'nav', 'aria-label': '작업 목록' },
    jobSearch(),
    state.status?.paused &&
      h(
        'div',
        { class: 'held' },
        h('span', null, '이 컴퓨터를 멈춰 뒀어요'),
        setupButton('다시 켜기', () => send({ type: 'pause', paused: false })),
      ),
    error && h('div', { class: 'note bad', role: 'alert' }, error),
    jobHead('데스크톱 작업', '새 데스크톱 작업', () => tabOpen(null, 'desktop')),
    desk.length > 0 ? jobSome('desktop', desk, jobDesk) : jobEmpty('아직 맡긴 일이 없어요'),
    h('hr'),
    jobHead('프로젝트', '프로젝트 추가', addOpen),
    projects.length > 0 ? projects : jobEmpty('프로젝트를 추가하면 여기에 보여요'),
  );
}
