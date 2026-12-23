// 쓰던 도구에서 Moda에게 맡기기 (A2, docs/허브.md 5v). core의 handoff{on, tools, busy, missing, error}.
// 켜면 Claude Code · Codex에 맡기기 도구를 넣는다. 맡길 때마다 이 앱이 확인 창으로 묻는다. app.js보다 먼저 읽힌다
const HANDOFF_TOOLS = [
  ['claude_code', 'Claude Code'],
  ['codex', 'Codex'],
];

/** 스위치 아래 한 줄 */
function handoffNote(s) {
  if (s.busy) return '바꾸는 중';
  if (s.error) return s.error;
  if (s.on) return '"Moda에게 맡겨"라고 말하면 돼요. 새 대화부터 적용돼요';
  if (s.missing.length > 0) return '이 컴퓨터에서 Claude Code · Codex를 찾지 못했어요';
  return 'Claude Code · Codex에서 하던 일을 Moda에게 넘겨요';
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 세션 탭이 부른다
function handoffView() {
  const s = state.handoff;
  if (!s) return null;
  const pick = (tools) => {
    state.handoffAsk = false;
    send({ type: 'handoff', tools });
    render();
  };
  const row = (title, text) =>
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'w' }, h('div', null, title), h('div', { class: 'long' }, text)),
    );
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('chat', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, '쓰던 도구에서 Moda에게 맡기기'),
        h('div', { role: s.error ? 'alert' : null }, handoffNote(s)),
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        disabled: s.busy,
        'aria-checked': s.on ? 'true' : 'false',
        'aria-label': s.on ? 'Moda에게 맡기기 끄기' : 'Moda에게 맡기기 켜기',
        onclick: () => {
          if (s.on) return pick([]);
          state.handoffAsk = !state.handoffAsk;
          render();
        },
      }),
    ),
    !s.on &&
      !s.busy &&
      state.handoffAsk && [
        row(
          '맡길 때마다 이 앱이 물어요',
          'Moda가 이 컴퓨터에서 따로 일해요. 보통 저장소의 사본과 새 브랜치에서 하고 지금 폴더는 그대로예요. 세션은 콘솔에서 봐요.',
        ),
        h(
          'div',
          { class: 'row-ft' },
          h(
            'button',
            {
              class: 'btn soft',
              type: 'button',
              onclick: () => {
                state.handoffAsk = false;
                render();
              },
            },
            '취소',
          ),
          h(
            'button',
            {
              class: 'btn accent',
              type: 'button',
              onclick: () => pick(HANDOFF_TOOLS.map(([tool]) => tool)),
            },
            '켜기',
          ),
        ),
      ],
    s.on &&
      h(
        'div',
        { class: 'gl' },
        h('div', { class: 'w' }, h('div', null, '맡길 도구'), h('div', null, '새 대화부터 적용')),
        HANDOFF_TOOLS.map(([tool, label]) => {
          const on = s.tools.includes(tool);
          return h(
            'button',
            {
              class: on ? 'chip' : 'chip r',
              type: 'button',
              disabled: s.busy,
              'aria-pressed': on ? 'true' : 'false',
              onclick: () => pick(on ? s.tools.filter((t) => t !== tool) : [...s.tools, tool]),
            },
            s.missing.includes(tool) ? `${label} 없음` : label,
          );
        }),
      ),
  );
}
