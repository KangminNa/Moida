// 일의 작은 줄들 (docs/허브.md 5d-2 · 8d장): 지금 이 컴퓨터를 쓰는 동작, 계속 도는 명령, 오늘 한 동작. 작업 목록은 jobs.js, 자리는 side.js.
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

/** 지금 이 컴퓨터를 쓰는 동작의 단계. 화면은 pane.js가 보인다 */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function runSteps(run) {
  const steps = run.steps ?? [];
  const at = Math.max(
    0,
    steps.findIndex((x) => x.state === 'now'),
  );
  const from = Math.max(0, Math.min(at - 4, steps.length - 10));
  const doneCount = steps.filter((x) => x.state === 'done').length;
  const DOTS = { done: 'ok', now: 'spin', fail: 'bad' };
  return [
    h(
      'div',
      { class: 'row-h' },
      h('b', null, run.goal),
      h('span', { class: 'count' }, `${Math.min(doneCount + 1, steps.length)} / ${steps.length}`),
    ),
    run.by && h('div', { class: 'note' }, `${run.by} 님이 시킴`),
    h(
      'div',
      null,
      steps
        .slice(from, from + 10)
        .map((x) => h('div', { class: `step ${x.state}` }, jobDot(DOTS[x.state] ?? ''), x.label)),
    ),
  ];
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
