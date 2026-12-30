// Moda를 부를 수 있는 도구 (A2, docs/허브.md 5v). core의 handoff{on, tools, busy, missing, error}.
// 연결하면 Claude Code · Codex에 맡기기 도구를 넣는다. 맡길 때마다 이 앱이 확인 창으로 묻는다. app.js보다 먼저 읽힌다
const HANDOFF_TOOLS = [
  ['claude_code', 'Claude Code'],
  ['codex', 'Codex'],
];

function handoffRow(s, tool, name) {
  const on = s.tools.includes(tool);
  const missing = s.missing.includes(tool);
  const asking = state.handoffAsk === tool;
  const set = (tools) => {
    state.handoffAsk = null;
    send({ type: 'handoff', tools });
    render();
  };
  const b = on
    ? setupButton('연결 끊기', () => set(s.tools.filter((t) => t !== tool)))
    : setupButton(
        asking ? '취소' : '연결',
        () => {
          state.handoffAsk = asking ? null : tool;
          render();
        },
        !asking,
      );
  b.disabled = s.busy;
  const note = on
    ? '연결됨 · "Moda에게 맡겨"라고 말하면 돼요'
    : missing
      ? '이 컴퓨터에 없어요'
      : '연결하면 하던 일을 Moda에게 넘길 수 있어요';
  return [
    setupRow('chat', name, note, missing && !on ? null : b),
    asking &&
      h(
        'div',
        { class: 'own-in' },
        h(
          'div',
          null,
          `${name}에서 하던 일을 Moda에게 넘길 수 있어요. 맡길 때마다 이 앱이 물어요. 보통 저장소의 사본에서 따로 일해서 지금 폴더는 그대로예요. 새 대화부터 적용돼요`,
        ),
        setupButton('연결하기', () => set([...s.tools, tool]), true),
      ),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: links.js가 부른다
function handoffView() {
  const s = state.handoff;
  if (!s) return null;
  return [
    h('div', { class: 'lab' }, 'Moda를 부를 수 있는 도구'),
    h(
      'div',
      { class: 'card grants' },
      HANDOFF_TOOLS.map(([tool, name]) => handoffRow(s, tool, name)),
      s.error && h('div', { class: 'own-in', role: 'alert' }, s.error),
    ),
  ];
}
