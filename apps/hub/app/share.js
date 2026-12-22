// 지난 세션 붙이기 (F1, docs/세션.md 11장). core의 share{on, tools, past, waiting, error, last}.
// 켜면 Claude Code · Codex의 첫 질문에 이어지는 지난 세션을 붙인다. 켜기 앞에 무엇이 어디로 가는지 먼저 보인다. app.js보다 먼저 읽힌다
const SHARE_TOOLS = [
  ['claude_code', 'Claude Code'],
  ['codex', 'Codex'],
];

/** 스위치 아래 한 줄: 지금 상태 */
function shareNote(s) {
  if (s.waiting) return '브라우저에서 승인을 기다려요';
  if (s.error) return s.error;
  if (!s.on) return '새 대화의 첫 질문에 이어지는 지난 세션을 붙여요';
  if (!s.last) return '새 대화의 첫 질문부터 붙여요';
  const at = new Date(s.last.at);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  const tool = s.last.tool === 'codex' ? 'Codex' : 'Claude Code';
  const what = { attached: '붙였어요', none: '이어지는 세션 없음', late: '고르지 못해 건너뜀' };
  return `${time} ${tool} · ${what[s.last.result] ?? ''}`;
}

function shareRow(title, text, ...rest) {
  return h('div', { class: 'gl' }, h('div', { class: 'w' }, h('div', null, title), text), ...rest);
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 세션 탭이 부른다
function shareView() {
  const s = state.share;
  if (!s) return null;
  const pick = (tools) => {
    state.shareAsk = false;
    send({ type: 'share', tools });
  };
  const toggle = (tool) =>
    pick(s.tools.includes(tool) ? s.tools.filter((t) => t !== tool) : [...s.tools, tool]);
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('chat', 16)),
      h('div', { class: 'w' }, h('div', null, '지난 세션 붙이기'), h('div', null, shareNote(s))),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        disabled: s.waiting,
        'aria-checked': s.on ? 'true' : 'false',
        'aria-label': s.on ? '지난 세션 붙이기 끄기' : '지난 세션 붙이기 켜기',
        onclick: () => {
          if (s.on) return pick([]);
          state.shareAsk = !state.shareAsk;
          render();
        },
      }),
    ),
    !s.on &&
      !s.waiting &&
      state.shareAsk && [
        shareRow(
          '붙인 글은 그 도구의 AI로 가요',
          h(
            'div',
            { class: 'long' },
            'Claude 대화가 Codex(OpenAI)로, Codex 대화가 Claude(Anthropic)로도 갈 수 있어요. 도구가 일하다가 더 찾아 읽기도 해요. 첫 답은 12초까지 늦어질 수 있어요.',
          ),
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
                state.shareAsk = false;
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
              onclick: () => pick(SHARE_TOOLS.map(([tool]) => tool)),
            },
            '승인하고 켜기',
          ),
        ),
      ],
    s.on &&
      shareRow(
        '붙일 도구',
        h('div', null, '새 대화부터 적용'),
        SHARE_TOOLS.map(([tool, label]) =>
          h(
            'button',
            {
              class: s.tools.includes(tool) ? 'chip' : 'chip r',
              type: 'button',
              'aria-pressed': s.tools.includes(tool) ? 'true' : 'false',
              onclick: () => toggle(tool),
            },
            label,
          ),
        ),
      ),
    s.on &&
      s.past.length > 0 &&
      shareRow(
        '필요할 때 스스로 찾아요',
        h(
          'div',
          { class: 'long' },
          `${SHARE_TOOLS.filter(([tool]) => s.past.includes(tool))
            .map(([, label]) => label)
            .join(' · ')}에 지난 세션 찾기 도구를 넣었어요. 처음 쓸 때 허락을 물을 수 있어요.`,
        ),
      ),
    s.on &&
      s.tools.includes('codex') &&
      shareRow(
        'Codex는 한 번 더 물어요',
        h('div', { class: 'long' }, 'Codex를 열면 새 훅을 믿을지 물어요. 믿는다고 해야 붙어요.'),
      ),
    s.on &&
      state.sessions?.auto &&
      !state.sessions.auto.on &&
      shareRow(
        '저절로 모으기가 꺼져 있어요',
        h(
          'div',
          { class: 'long' },
          '서버로 가져온 세션에서만 골라요. 켜 두면 방금 한 것도 찾아요.',
        ),
      ),
  );
}
