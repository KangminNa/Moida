// "Moda 일" 탭 (docs/허브.md 8d장): core의 works{items[{chatId, title, from, state, ask, progress, doing, at}], loaded, error}.
// 이 컴퓨터를 향한 일을 누가 시켰고 어디까지 했는지. 멈춤은 workStop{chatId}, 승인 · 답은 웹에서. app.js보다 먼저 읽힌다
const WORK_FROM = {
  app: '이 앱에서',
  claude_code: 'Claude Code에서 맡김',
  codex: 'Codex에서 맡김',
  web: '웹에서',
};

function workRow(title, note, action, bar = null) {
  return h(
    'div',
    { class: 'work' },
    h('div', null, h('b', { title }, title), h('small', null, note), bar),
    action,
  );
}

const workWeb = (label, chatId, main = false) => {
  const b = setupButton(label, () => openWeb(chatId), main);
  b.append(icon('out', 12, 2));
  return b;
};

function workNow(i) {
  const p = i.progress;
  const note = [WORK_FROM[i.from], i.doing, p && `${p.done}/${p.total}`]
    .filter(Boolean)
    .join(' · ');
  return workRow(
    i.title,
    note,
    setupButton('멈춤', () => send({ type: 'workStop', chatId: i.chatId })),
    p &&
      p.total > 0 &&
      h(
        'div',
        { class: 'pg', role: 'img', 'aria-label': `${p.total}단계 중 ${p.done}단계 끝남` },
        h('i', { style: `width:${Math.round((p.done / p.total) * 100)}%` }),
      ),
  );
}

function workWaiting(i) {
  const what = i.state === 'approval' ? '승인을 기다려요' : (i.ask ?? '답을 기다려요');
  return workRow(
    i.title,
    `${WORK_FROM[i.from]} · ${what}`,
    workWeb(i.state === 'approval' ? '웹에서 승인' : '웹에서 답하기', i.chatId, true),
  );
}

function workEnded(i) {
  const how = i.state === 'failed' ? '멈췄거나 끝내지 못함 · ' : '';
  return workRow(i.title, `${WORK_FROM[i.from]} · ${how}${clock(i.at)}`, workWeb('보기', i.chatId));
}

/** 지금 이 컴퓨터의 화면 · 파일 · 셸을 쓰는 동작 */
function runCard(run) {
  const steps = run.steps ?? [];
  const doneCount = steps.filter((x) => x.state === 'done').length;
  const at = Math.max(
    0,
    steps.findIndex((x) => x.state === 'now'),
  );
  const from = Math.max(0, Math.min(at - 2, steps.length - 6));
  const mark = (x) =>
    x.state === 'done' ? icon('check', 12, 2.4) : x.state === 'fail' ? icon('x', 12, 2.4) : '';
  return h(
    'div',
    { class: 'card' },
    h(
      'div',
      { class: 'top' },
      h('div', { class: 'h2' }, run.goal),
      h('div', { class: 'count' }, `${Math.min(doneCount + 1, steps.length)} / ${steps.length}`),
    ),
    h('div', { class: 'note' }, `${run.by ? `${run.by} 님이 시킴 · ` : ''}이 컴퓨터를 쓰는 중`),
    image(run.shot, '하는 중인 화면'),
    h(
      'div',
      { class: 'steps-now' },
      steps
        .slice(from, from + 6)
        .map((x) =>
          h('div', { class: `step ${x.state}` }, h('b', null, mark(x)), h('span', null, x.label)),
        ),
    ),
  );
}

function procRows() {
  if (state.procs.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '계속 도는 명령'),
    state.procs.map((p) =>
      workRow(
        p.name,
        p.command,
        setupButton('끄기', () => send({ type: 'procStop', procId: p.id })),
      ),
    ),
  ];
}

/** 이 컴퓨터에서 한 동작 (다른 사람이 시킨 것도) */
function actRows() {
  if (state.today.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '오늘 이 컴퓨터에서 한 동작'),
    state.today.slice(0, 5).map((t) => {
      const [cls, ic] = OUTCOME[t.outcome] ?? OUTCOME.failed;
      return h(
        'div',
        { class: 'row' },
        h('span', { class: 't' }, clock(t.at)),
        h('span', { class: 'g' }, t.by ? `${t.by} 님 · ${t.goal}` : t.goal),
        h('span', { class: cls, title: t.outcome }, icon(ic, 16, 2)),
      );
    }),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function worksView() {
  const w = state.works;
  const items = w?.items ?? [];
  const today = new Date().toDateString();
  const now = items.filter((i) => i.state === 'working');
  const waiting = items.filter((i) => i.state === 'approval' || i.state === 'asking');
  const ended = items.filter(
    (i) => (i.state === 'done' || i.state === 'failed') && new Date(i.at).toDateString() === today,
  );
  const paused = state.status?.paused;
  const quiet = paused ? '멈춰 뒀어요. 다시 켜야 Moda가 일해요' : '지금 하는 일이 없어요';
  return [
    h(
      'div',
      { class: 'body', 'data-keep': 'works' },
      todoSection(),
      h('div', { class: 'lab' }, '지금'),
      state.run && runCard(state.run),
      now.map(workNow),
      now.length === 0 &&
        !state.run &&
        h('div', { class: 'empty' }, w?.loaded || w?.error ? quiet : '불러오는 중…'),
      w?.error && h('div', { class: 'note bad', role: 'alert' }, w.error),
      directRows(),
      procRows(),
      waiting.length > 0 && [h('div', { class: 'lab' }, '기다리는 것'), waiting.map(workWaiting)],
      ended.length > 0 && [h('div', { class: 'lab' }, '오늘 끝난 것'), ended.map(workEnded)],
      actRows(),
      commandsCard(),
    ),
    h(
      'div',
      { class: 'ft' },
      state.run
        ? h(
            'button',
            {
              class: 'btn dark',
              type: 'button',
              onclick: () => send({ type: 'stop', scriptId: state.run.scriptId }),
            },
            icon('stop', 16, 2),
            '이 컴퓨터에서 손 떼기',
          )
        : h(
            'button',
            {
              class: 'btn soft',
              type: 'button',
              onclick: () => send({ type: 'pause', paused: !paused }),
            },
            icon('pause', 16, 2),
            paused ? '다시 켜기' : '이 컴퓨터 잠시 멈추기',
          ),
    ),
  ];
}
