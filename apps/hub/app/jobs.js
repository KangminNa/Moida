// 앱 화면의 왼쪽 칸 (docs/허브.md 5d-2장): 코드 · 데스크톱 고르기, 새 작업, 작업 목록. app.js보다 먼저 읽힌다.
// core의 works{items[{chatId, title, from, state, kind, place{dir, copy, branch}, queued, doing, progress, ask, at}]}를 그리고
// 연 작업은 job{do: 'open', chatId}로 알린다. 연 작업의 대화는 core의 job(talk.js가 그린다)
const JOB_KINDS = [
  ['code', '코드'],
  ['desktop', '데스크톱'],
];

const jobItems = (kind = state.kind) => (state.works?.items ?? []).filter((i) => i.kind === kind);
const jobWaits = (i) => i.state === 'approval' || i.state === 'asking';
/** 지금 연 작업의 목록 줄. 막 시작해 목록에 아직 없으면 null */
const jobItem = () =>
  (state.works?.items ?? []).find((i) => i.chatId === state.job?.chatId) ?? null;
/** 웹 · 다른 도구에서 연 작업은 여기서 보기 · 멈추기만 한다 (서버의 규칙) */
const jobAsks = () => jobItem()?.from !== 'web';
const folderName = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

function jobTitle() {
  const first = state.job?.lines?.find((l) => l.kind === 'me')?.text ?? '';
  const title = jobItem()?.title ?? first.split('\n')[0].slice(0, 60);
  return title || (state.job?.chatId ? '작업' : '새 작업');
}

/** 작업을 연다. null이면 새 작업. 쓰던 글은 작업마다 둔다 */
function jobOpen(chatId, kind = state.kind) {
  talkKeep();
  state.view = 'job';
  state.kind = kind;
  state.at[kind] = chatId;
  state.follow = true;
  send({ type: 'job', do: 'open', ...(chatId ? { chatId } : {}) });
  talkRestore(chatId, kind);
  render();
  if (!chatId) talkInput?.focus();
}

function jobRow(i) {
  const on = state.view === 'job' && i.chatId === state.job?.chatId;
  const wait = jobWaits(i);
  const [dot, note] = wait
    ? ['ask', i.state === 'approval' ? '승인을 기다려요' : '답을 기다려요']
    : i.queued
      ? ['', '앞의 일이 끝나면 시작해요']
      : i.state === 'working'
        ? ['run', i.doing || (i.progress ? `${i.progress.done}/${i.progress.total}` : '일하는 중')]
        : i.state === 'failed'
          ? ['bad', `끝내지 못했어요 · ${jobTime(i.at)}`]
          : ['ok', `끝났어요 · ${jobTime(i.at)}`];
  const from = i.from === 'app' ? '' : ` · ${WORK_FROM[i.from]}`;
  return h(
    'button',
    {
      class: on ? 'job on' : 'job',
      type: 'button',
      'aria-current': on ? 'true' : null,
      onclick: () => jobOpen(i.chatId),
    },
    h('b', null, i.title),
    h('span', null, h('i', { class: `dot ${dot}` }), h('em', null, `${note}${from}`)),
  );
}

function jobTime(at) {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString()
    ? clock(at)
    : `${d.getMonth() + 1}/${d.getDate()}`;
}

const jobGroup = (name, rows) => rows.length > 0 && [h('div', { class: 'lab' }, name), rows];

/** 목록에 아직 없는, 방금 시작한 작업 */
function jobFresh() {
  const j = state.job;
  if (!j?.chatId || jobItem() || state.at[state.kind] !== j.chatId || !j.lines?.length) return null;
  return jobRow({
    chatId: j.chatId,
    title: jobTitle(),
    from: 'app',
    state: j.state === 'sending' ? 'working' : j.state === 'question' ? 'asking' : j.state,
    queued: false,
    doing: '',
    progress: null,
    at: new Date().toISOString(),
  });
}

function jobCode() {
  const groups = new Map();
  for (const i of jobItems('code')) {
    const name = i.place ? folderName(i.place.dir) : '폴더 없이';
    groups.set(name, [...(groups.get(name) ?? []), jobRow(i)]);
  }
  return [[...groups].map(([name, rows]) => jobGroup(name, rows)), directRows()];
}

function jobDesktop() {
  const items = jobItems('desktop');
  const today = new Date().toDateString();
  const ended = items.filter((i) => i.state === 'done' || i.state === 'failed');
  const on = (i) => new Date(i.at).toDateString() === today;
  const pick = (test) => items.filter(test).map(jobRow);
  return [
    jobGroup('답을 기다림', pick(jobWaits)),
    jobGroup(
      '하는 중',
      pick((i) => i.state === 'working' && !i.queued),
    ),
    jobGroup(
      '차례 기다림',
      pick((i) => i.state === 'working' && i.queued),
    ),
    jobGroup('오늘 끝난 일', ended.filter(on).map(jobRow)),
    jobGroup('지난 일', ended.filter((i) => !on(i)).map(jobRow)),
  ];
}

function jobKinds() {
  return h(
    'div',
    { class: 'seg', role: 'tablist', 'aria-label': '작업 종류' },
    JOB_KINDS.map(([kind, name]) => {
      const live = jobItems(kind).filter((i) => i.state === 'working' || jobWaits(i));
      const wait = live.some(jobWaits);
      return h(
        'button',
        {
          type: 'button',
          role: 'tab',
          'aria-selected': state.kind === kind ? 'true' : 'false',
          onclick: () => jobOpen(state.at[kind], kind),
        },
        name,
        live.length > 0 &&
          h(
            'i',
            { class: wait ? 'ask' : null, title: wait ? '답을 기다리는 일이 있어요' : '하는 중' },
            String(live.length),
          ),
      );
    }),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function leftView(confirm) {
  const s = state.status;
  const w = state.works;
  const rows = [jobFresh(), state.kind === 'code' ? jobCode() : jobDesktop()]
    .flat(4)
    .filter(Boolean);
  return h(
    'aside',
    { class: 'l' },
    header(confirm),
    jobKinds(),
    h(
      'button',
      { class: 'btn dark new', type: 'button', onclick: () => jobOpen(null) },
      state.kind === 'code' ? '새 코드 작업' : '새 데스크톱 작업',
    ),
    s?.paused &&
      h(
        'div',
        { class: 'held' },
        h('span', null, '이 컴퓨터를 멈춰 뒀어요'),
        setupButton('다시 켜기', () => send({ type: 'pause', paused: false })),
      ),
    h(
      'nav',
      { class: 'jobs', 'data-keep': `jobs-${state.kind}`, 'aria-label': '작업 목록' },
      rows,
      rows.length === 0 &&
        h(
          'div',
          { class: 'empty' },
          w?.loaded || w?.error ? '아직 맡긴 일이 없어요' : '불러오는 중…',
        ),
      w?.error && h('div', { class: 'note bad', role: 'alert' }, w.error),
    ),
    toolChips(),
    h(
      'div',
      { class: 'foot' },
      h(
        'button',
        {
          class: 'text',
          type: 'button',
          'aria-pressed': state.view === 'settings' ? 'true' : 'false',
          onclick: () => {
            state.view = state.view === 'settings' ? 'job' : 'settings';
            render();
          },
        },
        '연결 · 권한 · 설정',
      ),
      h(
        'button',
        { class: 'text', type: 'button', disabled: !s?.web, onclick: () => openWeb() },
        '웹 콘솔',
      ),
    ),
  );
}
