// "연결" 탭 (docs/허브.md 8d장): 맨 위는 서비스와 사이트(connect.js), 그 아래는 Moda가 이어 주는 것. 어떤 AI와 했든 누가 했든 같은 작업의 세션을 모으고 붙인다.
// 그 아래에 Moda를 부를 수 있는 도구 · Moda가 쓰는 내 AI · 가리기와 뺄 것. app.js보다 먼저 읽힌다

/** 왼쪽 칸 아래: 이 컴퓨터의 도구가 Moda와 이어져 있는가 */
// biome-ignore lint/correctness/noUnusedVariables: jobs.js가 부른다
function toolChips() {
  const shared = state.share?.tools ?? [];
  const called = state.handoff?.tools ?? [];
  if (!state.share && !state.handoff) return null;
  return h(
    'div',
    { class: 'tools' },
    HANDOFF_TOOLS.map(([tool, name]) => {
      const on = shared.includes(tool) || called.includes(tool);
      const why = [
        shared.includes(tool) && '지난 세션을 붙여요',
        called.includes(tool) && 'Moda를 부를 수 있어요',
      ].filter(Boolean);
      return h(
        'button',
        {
          type: 'button',
          class: on ? null : 'off',
          title: on ? why.join(' · ') : '연결하기',
          onclick: () => settingsOpen('연결'),
        },
        name,
        on ? ' 연결됨' : ' 연결 안 됨',
      );
    }),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function linksView() {
  const c = state.claude;
  const walked = walkDetail();
  if (walked) return [h('div', { class: 'body', 'data-keep': 'walked' }, walked)];
  return [
    h(
      'div',
      { class: 'body', 'data-keep': 'links' },
      connectView(),
      h('div', { class: 'lab' }, '작업 이어 가기'),
      h(
        'div',
        { class: 'say' },
        '어떤 AI와 했든, 누가 했든 같은 작업이면 Moda가 지난 세션을 찾아 이어 줘요',
      ),
      autoView(),
      shareView(),
      sharedView(),
      handoffView(),
      c &&
        c.cli !== 'checking' && [
          h('div', { class: 'lab' }, 'Moda가 쓰는 내 AI'),
          h('div', { class: 'card grants setup' }, loginRows(c)),
        ],
      h('div', { class: 'lab' }, '가리기'),
      maskView(),
      skipView(),
      sessionRows(),
      directCard(),
    ),
  ];
}

/** 대화 탭의 한 번 묻기 (B1): 저절로 모으기를 아직 묻지 않았을 때만 */
function autoAskView() {
  const a = state.sessions?.auto;
  if (!a || a.on || a.asked) return null;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('sync', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, '세션을 저절로 모을까요?'),
        h('div', null, '5분마다 바뀐 세션을 서버로 보내요'),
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
          onclick: () => send({ type: 'sessionsAuto', on: false }),
        },
        '나중에',
      ),
      h(
        'button',
        {
          class: 'btn accent',
          type: 'button',
          onclick: () => send({ type: 'sessionsAuto', on: true, from: 'now' }),
        },
        '지금부터 켜기',
      ),
    ),
  );
}

/** 세션 저절로 모으기 (B1): 켜기 줄, 처음 켤 때 범위 고르기, 도구 칩 */
function autoView() {
  const a = state.sessions?.auto;
  if (!a) return null;
  const ago = (at) => {
    const min = Math.round((Date.now() - new Date(at).getTime()) / 60_000);
    return min < 1 ? '방금' : min < 60 ? `${min}분 전` : `${Math.round(min / 60)}시간 전`;
  };
  const what = !a.on
    ? '켜면 5분마다 바뀐 세션만 보내요'
    : a.last?.stopped
      ? `멈춤: ${a.last.stopped}`
      : a.last
        ? `마지막 ${ago(a.last.at)} · 새로 ${a.last.sent}${a.last.failed ? ` · 실패 ${a.last.failed}` : ''}`
        : a.nextAt
          ? '곧 첫 차례'
          : '서버에 붙으면 시작해요';
  const pick = (from) => {
    state.autoPick = false;
    send({ type: 'sessionsAuto', on: true, from });
  };
  const old = (state.sessions?.tools ?? []).reduce((n, t) => n + t.due, 0);
  const toggle = (tool) => {
    const tools = a.tools.includes(tool) ? a.tools.filter((t) => t !== tool) : [...a.tools, tool];
    if (tools.length) send({ type: 'sessionsAuto', on: true, tools });
  };
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('sync', 16)),
      h('div', { class: 'w' }, h('div', null, '저절로 모으기'), h('div', null, what)),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': a.on ? 'true' : 'false',
        'aria-label': a.on ? '저절로 모으기 끄기' : '저절로 모으기 켜기',
        onclick: () => {
          if (a.on) send({ type: 'sessionsAuto', on: false });
          else {
            state.autoPick = !state.autoPick;
            render();
          }
        },
      }),
    ),
    !a.on &&
      state.autoPick &&
      h(
        'div',
        { class: 'gl' },
        h(
          'div',
          { class: 'w' },
          h('div', null, '범위'),
          h('div', null, old ? `옛 세션 ${old}개` : '옛 세션 없음'),
        ),
        h('button', { class: 'btn soft', type: 'button', onclick: () => pick('all') }, '전부'),
        h(
          'button',
          { class: 'btn accent', type: 'button', onclick: () => pick('now') },
          '지금부터',
        ),
      ),
    a.on &&
      h(
        'div',
        { class: 'gl' },
        h(
          'div',
          { class: 'w' },
          h('div', null, '모을 도구'),
          h('div', null, '하나는 켜 둬야 해요'),
        ),
        [
          ['claude_code', 'Claude Code'],
          ['codex', 'Codex'],
        ].map(([tool, label]) =>
          h(
            'button',
            {
              class: a.tools.includes(tool) ? 'chip' : 'chip r',
              type: 'button',
              'aria-pressed': a.tools.includes(tool) ? 'true' : 'false',
              onclick: () => toggle(tool),
            },
            label,
          ),
        ),
      ),
    a.cliToo &&
      h(
        'div',
        { class: 'gl' },
        h(
          'div',
          { class: 'w' },
          h('div', null, 'CLI로도 보낸 적이 있어요'),
          h('div', null, '같은 세션이 둘이 될 수 있어요. 한쪽으로만 보내요'),
        ),
      ),
  );
}

/** 이 컴퓨터의 Claude Code · Codex 세션 (T6). 가져오기는 사람이 누를 때만 */
function sessionRows() {
  const s = state.sessions;
  const mb = (n) => `${(n / 1_048_576).toFixed(1)}MB`;
  const time = (at) => {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const tools = (s?.tools ?? []).map((t) =>
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('chat', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, t.label),
        h('div', null, t.files ? `${t.files}개 · ${mb(t.bytes)}` : '세션 없음'),
      ),
      h(
        'span',
        { class: t.due ? 'chip' : 'chip r' },
        t.due ? `새로 ${t.due}` : t.files ? '모두 보냄' : '없음',
      ),
    ),
  );
  const recent = (s?.recent ?? []).map((r) =>
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, r.name),
        h(
          'div',
          null,
          `${r.tool === 'codex' ? 'Codex' : 'Claude Code'} · ${time(r.at)} · ${mb(r.bytes)}`,
        ),
      ),
      h('span', { class: r.sent ? 'chip r' : 'chip' }, r.sent ? '보냄' : '새로'),
    ),
  );
  const due = (s?.tools ?? []).reduce((n, t) => n + t.due, 0);
  const last = s?.last;
  const note = s?.busy
    ? `가져오는 중 ${s.busy.done}/${s.busy.total}`
    : last?.stopped
      ? `멈춤: ${last.stopped}`
      : last
        ? `새로 ${last.sent} · 그대로 ${last.same}${last.failed ? ` · 실패 ${last.failed}` : ''}`
        : '내용은 서버로만 가고 이 앱에는 남지 않아요';
  const bring = setupButton(
    s?.busy ? '가져오는 중' : `서버로 가져오기 (${due})`,
    () => send({ type: 'sessionsImport' }),
    true,
  );
  bring.disabled = Boolean(s?.busy);
  const open = state.sessionsOpen === true;
  return [
    h('div', { class: 'lab' }, '이 컴퓨터의 세션'),
    h(
      'div',
      { class: 'card grants' },
      tools.length ? tools : h('div', { class: 'empty' }, '찾는 중'),
      open && recent,
      h(
        'div',
        { class: 'row-ft' },
        recent.length > 0 &&
          setupButton(open ? '접기' : '최근 세션', () => {
            state.sessionsOpen = !open;
            render();
          }),
        setupButton('다시 찾기', () => send({ type: 'sessionsScan' })),
        due > 0 && bring,
      ),
    ),
    h('div', { class: 'hint' }, icon('lock', 14), note),
  ];
}
