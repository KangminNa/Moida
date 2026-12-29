// 일의 작은 줄들 (docs/허브.md 5d-2 · 8d장): 지금 이 컴퓨터를 쓰는 동작, 계속 도는 명령, 오늘 한 동작. 작업 목록은 jobs.js.
// app.js보다 먼저 읽힌다
const WORK_FROM = {
  claude_code: 'Claude Code에서 맡김',
  codex: 'Codex에서 맡김',
  web: '웹에서',
};

function workRow(title, note, action) {
  return h(
    'div',
    { class: 'work' },
    h('div', null, h('b', { title }, title), h('small', null, note)),
    action,
  );
}

const workWeb = (label, chatId, main = false) => {
  const b = setupButton(label, () => openWeb(chatId), main);
  b.append(icon('out', 12, 2));
  return b;
};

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
