// 사람이 직접 연 Claude Code · Codex 세션 (docs/허브.md 5p-3). core의 direct{on, busy, tools, error, items}.
// 왼쪽 목록의 프로젝트 아래에는 지금 상태를, "연결" 탭에는 켜는 스위치를 보인다. 여기서 멈추거나 허락하는 길은 없다. app.js보다 먼저 읽힌다
const DIRECT_STATE = {
  wait: '답을 기다려요',
  fail: '오류로 멈췄어요',
  work: '일하는 중',
  done: '답을 마쳤어요',
  halt: '멈췄어요',
  quiet: '확인 안 됨',
};
const DIRECT_SEEN =
  '도구 · 폴더 이름 · 상태 · 고친 파일의 이름만 봐요. 팀의 콘솔에도 보이고, 모으지 않을 폴더의 것은 보내지 않아요. 다른 세션이 같은 파일을 고치면 내 AI에게도 알려요';

const directItems = () =>
  state.direct?.on
    ? state.direct.items.filter((i) => i.folder.toLowerCase().includes(jobFind()))
    : [];

const DIRECT_DOT = { wait: 'ask', fail: 'bad', work: 'spin', done: 'ok' };

/** 프로젝트 아래의 한 줄 */
// biome-ignore lint/correctness/noUnusedVariables: jobs.js가 부른다
const directRow = (i) =>
  h(
    'div',
    { class: 'code-job own' },
    h(
      'span',
      { class: 'job-t' },
      jobDot(DIRECT_DOT[i.state] ?? ''),
      h('b', null, HANDOFF_TOOLS.find(([t]) => t === i.tool)?.[1] ?? i.tool),
      h('small', null, '직접 연 세션'),
    ),
    h(
      'span',
      { class: 'job-n' },
      h('em', null, DIRECT_STATE[i.state]),
      overlapCount((o) => i.key === `direct:${i.tool}:${o.session}`),
      h('time', null, jobAgo(i.at)),
    ),
  );

// biome-ignore lint/correctness/noUnusedVariables: links.js가 부른다
function directCard() {
  const d = state.direct;
  if (!d) return null;
  const note = !d.on
    ? 'Claude Code · Codex가 답을 기다리거나 끝나면, 팀원과 같은 파일을 고치면 O.D가 알려요. 팀의 콘솔에도 도구 · 폴더 이름 · 상태 · 겹친 파일의 이름이 보여요'
    : d.tools.includes('codex')
      ? `${DIRECT_SEEN}. Codex는 훅을 믿을지 한 번 물어요`
      : DIRECT_SEEN;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, '직접 연 세션도 보기'),
        h('div', { class: 'long' }, note),
        d.error && h('div', { class: 'long bad', role: 'alert' }, d.error),
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': d.on ? 'true' : 'false',
        'aria-label': '직접 연 세션도 보기',
        disabled: d.busy,
        onclick: () => send({ type: 'direct', on: !d.on }),
      }),
    ),
  );
}
