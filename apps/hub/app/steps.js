// 처음 준비의 세 단계 (2026-12-26, docs/허브.md): 1 Moida에 연결 → 2 내 AI → 3 허락하고 부를 곳 고르기.
// 앱에서 새로 로그인하면 탭 대신 보이고 [시작하기]를 누르면 닫힌다. core의 claude.first{open, busy, tools, error}.
// app.js보다 먼저 읽힌다. Moda는 이 앱의 창을 다루지 못하므로 여기서 허용한 것은 이 컴퓨터 앞의 사람이 한 것이다

const STEP_NAMES = ['연결', '내 AI', '쓸 곳'];
const CALL_TOOLS = [
  ['claude_code', 'Claude Code'],
  ['codex', 'Codex'],
];

/** 지금 몇 번째인가 */
function stepMark(at) {
  return h(
    'ol',
    { class: 'steps', 'aria-label': `처음 준비 3단계 중 ${at}단계` },
    STEP_NAMES.map((name, i) =>
      h(
        'li',
        {
          class: i + 1 < at ? 'done' : i + 1 === at ? 'now' : null,
          'aria-current': i + 1 === at ? 'step' : null,
        },
        h('span', null, i + 1 < at ? icon('check', 12, 2.4) : String(i + 1)),
        name,
      ),
    ),
  );
}

function stepGo(at) {
  return () => {
    state.step = at;
    render();
  };
}

function stepFoot(back, next, label, main) {
  return h(
    'div',
    { class: 'ft' },
    back && h('button', { class: 'btn soft', type: 'button', onclick: back }, '이전'),
    h('button', { class: main ? 'btn accent' : 'btn soft', type: 'button', onclick: next }, label),
  );
}

function stepAi(c) {
  const ready = aiOn(c);
  return [
    h(
      'div',
      { class: 'body' },
      stepMark(2),
      h('div', { class: 'h2' }, '내 AI로 로그인'),
      h('div', { class: 'note' }, '내 구독으로 이 컴퓨터에서 일해요. 하나만 해도 돼요'),
      h('div', { class: 'card grants setup' }, loginRows(c)),
    ),
    stepFoot(null, stepGo(3), ready ? '다음' : '나중에', ready),
  ];
}

const allowed = (hand) =>
  state.grants.filter((g) => g.hand === hand && g.mode === 'write' && !g.localOff);
const done = (text) => h('span', { class: 'chip' }, text);

/** 이 컴퓨터에서 맡길 것 */
function allowRows(first) {
  const off = first.busy || !state.status?.connected;
  const button = (label, what) => {
    const b = setupButton(label, () => send({ type: 'setup', do: what }), true);
    b.disabled = off;
    return b;
  };
  const folders = allowed('files');
  return [
    state.ready?.desktop &&
      setupRow(
        'desktop',
        '앱과 브라우저',
        '화면을 보고 누르고 입력해요',
        allowed('desktop').some((g) => !g.target) ? done('허용함') : button('허용', 'desktop'),
      ),
    setupRow(
      'files',
      '작업 폴더',
      folders.length
        ? folders.map((g) => g.target || '전체').join(' · ')
        : '고른 폴더에서만 파일을 고치고 명령을 돌려요. 위험한 명령은 먼저 물어요',
      button(folders.length ? '더하기' : '고르기', 'folder'),
    ),
    first.error &&
      h(
        'div',
        { class: 'own-in' },
        h('div', { role: 'alert' }, first.error),
        setupButton('웹에서 허용', openWeb),
      ),
  ];
}

/** Moda를 부를 곳. 도구는 이 컴퓨터에 있는 것만 */
function callRows(first) {
  const s = state.handoff;
  const connect = (tool) => () => send({ type: 'handoff', tools: [...(s?.tools ?? []), tool] });
  return [
    setupRow('chat', 'Moida 앱', '이 창에서 바로 말해요', done('준비됨')),
    s &&
      CALL_TOOLS.filter(([tool]) => first.tools.includes(tool)).map(([tool, name]) => {
        const on = s.tools.includes(tool);
        const b = on ? done('연결됨') : setupButton('연결', connect(tool), true);
        if (!on) b.disabled = s.busy;
        return setupRow('chat', name, '"Moda에게 맡겨"라고 말하면 돼요', b);
      }),
    s?.error && h('div', { class: 'own-in', role: 'alert' }, s.error),
  ].flat();
}

function stepUse(c) {
  const p = state.osPerm;
  const lacksOs = p && !(p.accessibility && p.events && p.screen) && allowed('desktop').length > 0;
  return [
    h(
      'div',
      { class: 'body' },
      stepMark(3),
      waitCards(),
      h('div', { class: 'h2' }, 'Moda에게 허락할 것'),
      h('div', { class: 'note' }, '언제든 설정의 권한에서 끌 수 있어요'),
      h(
        'div',
        { class: 'card grants setup' },
        allowRows(c.first),
        lacksOs &&
          setupRow(
            'lock',
            'macOS 권한',
            '시스템 설정에서 Moida를 켜 주세요',
            setupButton('켜기', () => send({ type: 'osPermAsk' }), true),
          ),
      ),
      h('div', { class: 'h2' }, 'Moda를 부를 곳'),
      h('div', { class: 'card grants setup' }, callRows(c.first)),
    ),
    stepFoot(stepGo(2), () => send({ type: 'setup', do: 'done' }), '시작하기', true),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function stepsView() {
  const c = state.claude;
  return state.step === 3 ? stepUse(c) : stepAi(c);
}
