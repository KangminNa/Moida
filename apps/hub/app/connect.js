// "연결" 탭의 위쪽 (docs/MCP.md 13장): 서비스 이름이나 주소로 찾기, 팀이 붙여 둔 서비스, 이 컴퓨터의 사이트. app.js보다 먼저 읽힌다.
// core의 connects{can, canAdd, services, sites, picks, kinds, shelf, asked, found, busy, error}를 그리고 connect{do, …}로 돌려보낸다.
// 서비스 더하기 · 로그인은 웹에서, 사이트는 여기서 더한다. 자주 쓰는 곳 · 메뉴 알아보기 · 둘러보기는 walks.js
let connectFinding = null;
let connectAddress = null;
let connectName = null;
/** 다른 사람이 만든 것을 펼쳤나 · 빼려고 한 번 누른 사이트 */
let connectOthers = false;
let connectDrop = null;

const CONNECT_STATE = {
  ready: ['ok', '연결됨'],
  off: ['', '꺼 둠'],
  login: ['ask', '로그인 필요'],
  key: ['ask', '키 필요'],
  changed: ['ask', '도구가 바뀜'],
  failed: ['bad', '연결 안 됨'],
  waiting: ['', '확인 전'],
};
const CONNECT_LOGIN = {
  oauth: '로그인하면 바로 쓸 수 있어요',
  key: '키를 넣으면 쓸 수 있어요',
  open: '로그인 없이 쓸 수 있어요',
};

const connectTell = (what, more) => send({ type: 'connect', do: what, ...more });

/** 다시 그려도 커서를 지킬 칸인가 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const connectTyping = (el) =>
  el !== null && [connectFinding, connectAddress, connectName].includes(el);

/** 연결 탭이 보이는 동안만 core가 서버에 묻는다 */
let connectSeen = false;
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function connectWatch() {
  const on = state.view === 'settings' && state.tab === '연결';
  const seen = on && state.login?.state === 'done' && document.visibilityState === 'visible';
  if (seen === connectSeen) return;
  connectSeen = seen;
  connectTell(seen ? 'open' : 'close');
}

function connectField(label, placeholder, value = '') {
  return h('input', {
    type: 'text',
    placeholder,
    'aria-label': label,
    spellcheck: 'false',
    autocomplete: 'off',
    value,
  });
}

/** 글자 하나를 넣은 네모 · 이름 · 설명 줄들 · 오른쪽 */
function connectRow(title, lines, ...right) {
  const mark = [...title.trim()][0]?.toUpperCase() ?? '';
  return connectLine(mark, title, lines, right);
}

function connectLine(mark, title, lines, right) {
  return h(
    'div',
    { class: 'cn-r' },
    h('span', { class: 'cn-i', 'aria-hidden': 'true' }, mark),
    h(
      'div',
      { class: 'cn-w' },
      h('b', null, title),
      lines.filter(Boolean).map((l) => h('div', null, l)),
    ),
    right,
  );
}

const connectKind = (name) => h('span', { class: 'cn-k' }, name);

function connectPart(name, note, rows) {
  return h(
    'section',
    { 'aria-label': name },
    h('div', { class: 'cn-h' }, h('h3', null, name), note && h('span', null, note)),
    h('div', { class: 'cn-l' }, rows),
  );
}

function connectService(s) {
  const [tone, label] = CONNECT_STATE[s.state] ?? ['', ''];
  const line = [
    s.tools > 0 && `도구 ${s.tools}개`,
    s.held > 0 && `사람이 직접 할 ${s.held}개는 꺼 둠`,
  ];
  const web = ['login', 'key', 'changed', 'failed'].includes(s.state) && state.connects.canAdd;
  const chip = web
    ? h(
        'button',
        {
          class: `cn-s ${tone}`,
          type: 'button',
          title: '웹에서 열기',
          onclick: () => connectTell('web', { q: '' }),
        },
        label,
        icon('out', 13),
      )
    : h('span', { class: `cn-s ${tone}` }, label);
  return connectRow(
    s.title,
    [line.filter(Boolean).join(' · ')],
    connectKind(s.kind === 'api' ? 'API' : 'MCP'),
    chip,
  );
}

function connectSite(s) {
  const pages = (state.maps?.items ?? []).find((m) => m.site === s.site)?.count ?? 0;
  const knows = [
    pages > 0 && `화면 ${pages}개를 기억`,
    s.reads.length > 0 && `바로 읽기 ${s.reads.length}개(${s.reads.slice(0, 3).join(' · ')})`,
  ].filter(Boolean);
  const sure = connectDrop === s.id;
  const drop = setupButton(sure ? '정말 빼기' : '빼기', () => {
    connectDrop = sure ? null : s.id;
    if (sure) connectTell('drop', { id: s.id });
    render();
  });
  drop.setAttribute('aria-label', `${s.name} ${sure ? '정말 빼기' : '빼기'}`);
  drop.disabled = state.connects.busy;
  return connectRow(
    s.name,
    [s.name === s.site ? null : s.site, walkSays(s.site, knows) || '아직 해 본 일이 없어요'],
    s.watchMinutes && h('span', { class: 'cn-s ok' }, `${s.watchMinutes}분마다 확인`),
    walkButton(s),
    drop,
  );
}

function connectLists(c) {
  const more = walkOthers(c.sites);
  return [
    walkPicks(c.picks),
    connectPart(
      '서비스',
      '팀 모두 · 관리자가 더해요',
      c.services.length
        ? c.services.map(connectService)
        : h('p', { class: 'cn-none' }, c.canAdd ? '위에서 이름으로 찾아 더해요' : '아직 없어요'),
    ),
    connectPart(
      '사이트',
      '이 컴퓨터의 Chrome 로그인을 써요',
      c.sites.length + more.length
        ? [c.sites.map(connectSite), more]
        : h('p', { class: 'cn-none' }, '자주 쓰는 사이트의 주소를 위에 넣어 더해요'),
    ),
    walkShelf(c),
  ];
}

const connectSays = (w, main) =>
  w.official
    ? [`회사(${w.publisher})가 직접 만든 공식 MCP예요`, CONNECT_LOGIN[w.login]]
    : [
        w.does,
        main
          ? `게시자 ${w.publisher} · 찾던 서비스가 맞는지 주소를 확인해 주세요`
          : `게시자 ${w.publisher}`,
      ];

function connectWeb(way, main) {
  if (way.added) return h('span', { class: 'cn-s ok' }, '더해 둠');
  const b = setupButton(
    '웹에서 더하기',
    () => connectTell('web', { q: state.connects.asked }),
    main,
  );
  b.append(icon('out', 13));
  return b;
}

/** 사이트로 쓰기: 이름과 주소를 확인하고 더한다 */
function connectSiteForm(found) {
  const c = state.connects;
  const add = () => {
    const url = connectAddress.value.trim();
    if (!url) return connectAddress.focus();
    connectTell('site', { url, name: connectName.value.trim() });
  };
  const enter = (e) => {
    if (e.key === 'Enter' && !e.isComposing) add();
  };
  connectName ??= connectField('사이트 이름', '이름', found.title ?? '');
  connectAddress ??= connectField('사이트 주소', '회사에서 쓰는 주소', found.site ?? '');
  connectName.onkeydown = enter;
  connectAddress.onkeydown = enter;
  const b = setupButton('더하기', add, !found.official);
  b.disabled = c.busy;
  return h(
    'div',
    { class: 'cn-r' },
    h('span', { class: 'cn-i' }, icon('desktop', 15)),
    h(
      'div',
      { class: 'cn-w' },
      h('b', null, '사이트로 쓰기'),
      h('div', null, '이 컴퓨터의 Chrome에 로그인된 화면에서 일해요'),
      h('div', { class: 'cn-f' }, connectName, connectAddress),
    ),
    connectKind('사이트'),
    b,
  );
}

function connectFound(c) {
  const { found } = c;
  if (!found) return c.error ? null : h('p', { class: 'cn-none' }, '찾는 중이에요');
  const { official, others } = found;
  const fold = others.length > 0 && [
    connectLine(
      '?',
      `다른 사람이 만든 MCP ${others.length}개`,
      ['회사가 만든 것이 아니라서 접어 뒀어요'],
      setupButton(connectOthers ? '접기' : '보기', () => {
        connectOthers = !connectOthers;
        render();
      }),
    ),
    connectOthers &&
      others.map((w) =>
        connectRow(w.title, connectSays(w), connectKind('MCP'), connectWeb(w, false)),
      ),
  ];
  const at = found.syncedAt && new Date(found.syncedAt);
  return [
    official &&
      connectPart(
        official.official ? '가장 좋은 방법' : '찾은 MCP',
        null,
        connectRow(
          official.title,
          connectSays(official, true),
          connectKind(official.official ? '공식 MCP' : 'MCP'),
          connectWeb(official, true),
        ),
      ),
    connectPart(official ? '다른 방법' : '방법', null, [connectSiteForm(found), fold]),
    h(
      'p',
      { class: 'cn-n' },
      '보내기 · 지우기 · 결제 도구는 꺼진 채로 더해져요',
      at && ` · 목록은 매일 새로 받아요 (${autoDay(found.syncedAt)})`,
    ),
  ];
}

/** 찾기를 시작하거나(말이 있으면) 그만둔다 */
function connectGo(q) {
  connectAddress = null;
  connectName = null;
  connectOthers = false;
  connectTell('find', { q });
}

// biome-ignore lint/correctness/noUnusedVariables: links.js가 부른다
function connectView() {
  const c = state.connects;
  if (!c?.can) return null;
  if (!connectFinding) {
    connectFinding = connectField('연결 찾기', '서비스 이름이나 주소를 넣으세요');
    connectFinding.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') connectGo(connectFinding.value.trim());
      if (e.key === 'Escape') connectClose();
    };
  }
  const asked = c.asked !== null;
  return h(
    'div',
    { class: 'cn' },
    h(
      'label',
      { class: 'cn-in' },
      icon('search', 16),
      connectFinding,
      asked
        ? iconButton('x', '찾기 그만두기', connectClose)
        : setupButton('찾기', () => connectGo(connectFinding.value.trim())),
    ),
    c.error && h('div', { class: 'note bad', role: 'alert' }, c.error),
    asked ? connectFound(c) : connectLists(c),
  );
}

function connectClose() {
  connectFinding.value = '';
  connectGo('');
}

/** core가 찾기를 닫았으면(사이트를 더함) 칸도 비운다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function connectTake(msg) {
  if (state.connects?.asked && msg.asked === null && connectFinding) connectFinding.value = '';
  if (msg.asked === null) {
    connectAddress = null;
    connectName = null;
  }
  if (!msg.sites.some((s) => s.id === connectDrop)) connectDrop = null;
  state.connects = msg;
}
