// 지난 세션 붙이기 (F1, docs/세션.md 11장). core의 share{on, tools, missing, past, waiting, error, last, book}.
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

/** 30일 성적 한 줄 (F3). 아직 없으면 빈 글 */
function shareCounts(c) {
  if (c.attached + c.none + c.late === 0) return '';
  const time = c.ms === null ? '' : ` · 보통 ${Math.max(1, Math.round(c.ms / 1000))}초`;
  return `최근 30일 · 붙임 ${c.attached} · 없음 ${c.none} · 건너뜀 ${c.late}${time}`;
}

function shareWhen(iso) {
  const at = new Date(iso);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  const today = at.toDateString() === new Date().toDateString();
  return today ? time : `${at.getMonth() + 1}/${at.getDate()} ${time}`;
}

/** 붙인 회차 하나. 빼기를 누르면 둘 중에 고른다 */
function sharePick(item, p) {
  const key = `${item.planId}:${p.sessionId}:${p.n}`;
  const asking = state.shareDrop === key;
  const drop = (mark) => {
    state.shareDrop = null;
    send({ type: 'shareMark', planId: item.planId, sessionId: p.sessionId, n: p.n, mark });
    render();
  };
  const choice = (mark, title, text) =>
    h(
      'button',
      { class: 'opt', type: 'button', onclick: () => drop(mark) },
      h('span', { class: 'opt-t' }, title),
      h('span', { class: 'opt-s' }, text),
    );
  return h(
    'div',
    { class: 'pick' },
    h(
      'div',
      { class: 'pick-hd' },
      h(
        'div',
        { class: 'w' },
        h('div', null, p.title || p.ask || '제목 없는 세션'),
        h(
          'div',
          null,
          [p.at && shareWhen(p.at), p.ask !== p.title && p.ask].filter(Boolean).join(' · '),
        ),
      ),
      p.mark === 'withhold'
        ? h('span', { class: 'chip r' }, '보내지 않음')
        : [
            p.mark === 'misfit' && h('span', { class: 'chip r' }, '안 맞음'),
            h(
              'button',
              {
                class: 'btn soft small',
                type: 'button',
                'aria-expanded': asking ? 'true' : 'false',
                onclick: () => {
                  state.shareDrop = asking ? null : key;
                  render();
                },
              },
              asking ? '취소' : '빼기',
            ),
          ],
    ),
    asking && [
      p.mark === null &&
        choice('misfit', '이 질문엔 안 맞았어요', '기록만 남고 다음에 또 붙을 수 있어요'),
      choice('withhold', '이 세션은 다시 보내지 않기', '모든 컴퓨터의 AI 도구에서 빠져요'),
    ],
  );
}

/** 최근에 붙인 것 (F3): 질문을 누르면 붙인 회차가 펼쳐진다 */
// biome-ignore lint/correctness/noUnusedVariables: links.js가 부른다
function sharedView() {
  const s = state.share;
  const items = s?.on ? s.book?.items : null;
  if (!items || items.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '최근에 붙인 것'),
    h(
      'div',
      { class: 'card grants shared' },
      items.map((item) => {
        const open = state.shareOpen === item.planId;
        return h(
          'div',
          { class: 'shared-it' },
          h(
            'button',
            {
              class: 'shared-hd',
              type: 'button',
              'aria-expanded': open ? 'true' : 'false',
              onclick: () => {
                state.shareOpen = open ? null : item.planId;
                state.shareDrop = null;
                render();
              },
            },
            h('span', { class: 'shared-t' }, item.request),
            h(
              'span',
              { class: 'shared-s' },
              `${shareWhen(item.at)} · ${item.tool === 'codex' ? 'Codex' : 'Claude Code'} · ${item.picks.length}개`,
            ),
          ),
          open && item.picks.map((p) => sharePick(item, p)),
        );
      }),
    ),
    s.book.error && h('div', { class: 'hint', role: 'alert' }, s.book.error),
    h(
      'div',
      { class: 'hint' },
      '이미 붙인 글은 그 대화에서 뺄 수 없어요. 다음 질문부터 적용돼요. 다시 보내기는 웹의 세션 화면에서 할 수 있어요.',
    ),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: links.js가 부른다
function shareView() {
  const s = state.share;
  if (!s) return null;
  const counts = s.on && s.book ? shareCounts(s.book.counts) : '';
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
      h(
        'div',
        { class: 'w' },
        h('div', null, '지난 세션 붙이기'),
        h('div', null, shareNote(s)),
        counts && h('div', null, counts),
      ),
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
    s.missing?.length > 0 &&
      shareRow(
        `${SHARE_TOOLS.filter(([tool]) => s.missing.includes(tool))
          .map(([, label]) => label)
          .join(' · ')}는 켜지 않았어요`,
        h(
          'div',
          { class: 'long' },
          '이 컴퓨터에서 쓴 적이 없어요. 한 번 로그인한 뒤 다시 골라 주세요.',
        ),
      ),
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
