// 연결 탭의 자주 쓰는 곳 · 메뉴 알아보기 · 둘러보기 (docs/MCP.md 13.9, 허브.md 8n-9장). connect.js의 connectRow · connectPart를 쓴다 (함께 읽힌다).
// core의 walks{now, items, see, error}를 그리고 walk{do, …}로 돌려보낸다

/** 둘러보기에서 고른 분류 */
let walkKind = null;
/** 지우려고 한 번 눌렀나 */
let walkSure = false;

const WALK_SHUT = {
  leave: '나가는 단추',
  change: '바꾸는 단추',
  held: '저장하려는 요청이라 막음',
};
const WALK_END = {
  limit: '화면이 많아 여기까지 봤어요',
  login: '로그인이 풀려서 여기까지 봤어요',
  stopped: '멈춘 데까지 봤어요',
  lost: 'Chrome의 탭이 닫혀서 여기까지 봤어요',
};

const walkTell = (what, more) => send({ type: 'walk', do: what, ...more });
const walkedOf = (site) => (state.walks?.items ?? []).find((w) => w.site === site);
const walkPages = (site) => (state.maps?.items ?? []).find((m) => m.site === site)?.count ?? 0;

function walkDay(iso) {
  const d = new Date(iso);
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  return days === 0 ? '오늘' : days === 1 ? '어제' : autoDay(iso);
}

/** 메뉴를 알아보는 중이면 그것을, 아니면 아는 것을 */
// biome-ignore lint/correctness/noUnusedVariables: connect.js가 부른다
function walkSays(site, knows) {
  const { now, error } = state.walks ?? {};
  if (now?.site === site)
    return now.pages > 0
      ? `메뉴 알아보는 중 · 화면 ${now.pages}개를 봤어요`
      : '메뉴 알아보는 중 · Chrome에 연결하고 있어요';
  if (error?.site === site) return error.text;
  const was = walkedOf(site);
  return [...knows, was && `${walkDay(was.at)} 알아봄`].filter(Boolean).join(' · ');
}

/** 처음 누르는 단추. Chrome 직접 연결이 꺼져 있으면 함께 켠다 */
function walkStart(site, url, main = false) {
  const b = setupButton(
    state.page?.on ? '메뉴 알아보기' : 'Chrome 직접 연결 켜고 알아보기',
    () => walkTell('start', { url }),
    main,
  );
  if (!state.page?.on) b.title = PAGE_RISK;
  b.setAttribute('aria-label', `${site} ${b.textContent}`);
  // 한 번에 한 곳만 본다
  b.disabled = !!state.walks?.now;
  return b;
}

function walkStop(name) {
  const b = setupButton('멈추기', () => walkTell('stop'));
  b.setAttribute('aria-label', `${name} 메뉴 알아보기 멈추기`);
  return b;
}

function walkSee(name, site) {
  const b = setupButton('보기', () => {
    walkSure = false;
    walkTell('see', { site });
  });
  b.setAttribute('aria-label', `${name} 알아본 메뉴 보기`);
  return b;
}

/** 사이트 줄의 오른쪽. 데스크톱을 다루지 않는 컴퓨터에는 없다 */
function walkButton({ name, site, url }) {
  if (!state.page || !state.walks) return null;
  if (state.walks.now?.site === site) return walkStop(name);
  return walkedOf(site) ? walkSee(name, site) : walkStart(name, url);
}

/** 사이트 목록에 더하지 않고 알아본 곳. 이 컴퓨터만 안다 */
// biome-ignore lint/correctness/noUnusedVariables: connect.js가 부른다
function walkOthers(sites) {
  const { now, items = [] } = state.walks ?? {};
  const all = [...new Set([now?.site, ...items.map((w) => w.site)].filter(Boolean))];
  return all
    .filter((site) => !sites.some((s) => s.site === site))
    .map((site) => {
      const pages = walkPages(site);
      return connectRow(
        site,
        [walkSays(site, [pages > 0 && `화면 ${pages}개를 기억`])],
        walkButton({ name: site, site, url: walkedOf(site)?.url }),
      );
    });
}

// biome-ignore lint/correctness/noUnusedVariables: connect.js가 부른다
function walkPicks(picks) {
  const { now, error } = state.walks ?? {};
  // 메뉴 알아보기는 이 컴퓨터가 할 수 있을 때만 권한다
  const list = (picks ?? []).filter((p) => p.way === 'mcp' || (state.page && p.site !== now?.site));
  if (list.length === 0) return null;
  const row = (p) => {
    const mcp = p.way === 'mcp';
    const no = setupButton('괜찮아요', () => connectTell('no', { site: p.site }));
    no.setAttribute('aria-label', `${p.title} 괜찮아요`);
    return connectRow(
      p.title,
      [
        `최근 2주에 ${p.times}번 일했어요 · ${
          mcp
            ? '공식 MCP로 바꾸면 화면을 열지 않고 해요'
            : '메뉴를 미리 알아 두면 처음 하는 일도 빨라요'
        }`,
        error?.site === p.site && error.text,
      ],
      connectKind(mcp ? '공식 MCP' : '사이트'),
      mcp ? walkAdd(p.title, true) : walkStart(p.title, p.url, true),
      no,
    );
  };
  return connectPart('자주 쓰는 곳', '이 컴퓨터에서 시킨 일로 골랐어요', list.map(row));
}

/** 서비스 더하기는 웹에서 한다 */
function walkAdd(title, main = false) {
  const b = setupButton('웹에서 더하기', () => connectTell('web', { q: title }), main);
  b.setAttribute('aria-label', `${title} 웹에서 더하기`);
  b.append(icon('out', 13));
  return b;
}

/** 둘러보기: 분류 하나씩 */
// biome-ignore lint/correctness/noUnusedVariables: connect.js가 부른다
function walkShelf({ kinds = [], shelf = [], canAdd }) {
  if (kinds.length === 0) return null;
  const on = kinds.some((k) => k.key === walkKind) ? walkKind : kinds[0].key;
  const chip = (k) =>
    h(
      'button',
      {
        class: 'wk-c',
        type: 'button',
        'aria-pressed': k.key === on ? 'true' : 'false',
        onclick: () => {
          walkKind = k.key;
          render();
        },
      },
      k.title,
    );
  const rows = shelf
    .filter((s) => s.kind === on)
    .map((s) =>
      connectRow(
        s.title,
        [s.does],
        connectKind('공식 MCP'),
        s.added ? h('span', { class: 'cn-s ok' }, '더해 둠') : canAdd && walkAdd(s.title),
      ),
    );
  const part = connectPart('둘러보기', '회사가 직접 만든 연결만', rows);
  part.insertBefore(
    h('div', { class: 'wk-k', role: 'group', 'aria-label': '분류' }, kinds.map(chip)),
    part.lastChild,
  );
  return part;
}

/** 지도를 나무 차례로. 화면이 따로 없는 묶음 이름도 넣는다 */
function walkTree(places) {
  const nodes = new Map();
  for (const p of places)
    for (let n = 1; n <= p.path.length; n++) {
      const path = p.path.slice(0, n);
      const key = path.join('\n');
      const was = nodes.get(key) ?? { path, fields: [], under: 0 };
      nodes.set(
        key,
        n === p.path.length ? { ...was, fields: p.fields } : { ...was, under: was.under + 1 },
      );
    }
  const order = [...nodes.keys()];
  const first = (path) => path.map((_, n) => order.indexOf(path.slice(0, n + 1).join('\n')));
  return [...nodes.values()].sort((a, b) => {
    const [x, y] = [first(a.path), first(b.path)];
    for (let n = 0; n < Math.min(x.length, y.length); n++) if (x[n] !== y[n]) return x[n] - y[n];
    return x.length - y.length;
  });
}

const walkLine = (deep, name, more) =>
  h(
    'div',
    { class: `wk-l d${Math.min(deep, 4)}` },
    h('span', null, name),
    more && h('span', null, more),
  );

/** 알아본 메뉴 펼쳐 보기 */
// biome-ignore lint/correctness/noUnusedVariables: links.js가 부른다
function walkDetail() {
  const see = state.walks?.see;
  const was = see && walkedOf(see.site);
  if (!was) return null;
  const mine = (state.connects.sites ?? []).find((s) => s.site === see.site);
  const sec = Math.max(1, Math.round(was.ms / 1000));
  const took = sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분 ${sec % 60}초`;
  const going = state.walks.now?.site === see.site;
  const again = going
    ? walkStop(mine?.name ?? see.site)
    : setupButton('다시 알아보기', () => walkTell('start', { url: was.url }));
  if (!going) again.disabled = !!state.walks.now;
  const back = iconButton('back', '연결로 돌아가기', () => walkTell('see', { site: null }));
  return h(
    'div',
    { class: 'cn' },
    h(
      'div',
      { class: 'wk-h' },
      back,
      h(
        'div',
        { class: 'cn-w' },
        h('b', null, mine?.name ?? see.site),
        h(
          'div',
          null,
          going
            ? walkSays(see.site, [])
            : `화면 ${walkPages(see.site)}개를 기억 · ${walkDay(was.at)} ${took} 동안 알아봄 · 이 컴퓨터에만 있어요`,
        ),
        !going && WALK_END[was.why] && h('div', null, WALK_END[was.why]),
      ),
      again,
      setupButton(walkSure ? '정말 지우기' : '지우기', () => {
        if (walkSure) send({ type: 'mapOff', id: see.site });
        walkSure = !walkSure;
        render();
      }),
    ),
    connectPart(
      '알아본 메뉴',
      null,
      walkTree(see.places).map((n) =>
        walkLine(
          n.path.length - 1,
          n.path.at(-1),
          n.under > 0 ? `화면 ${n.under}개` : n.fields.slice(0, 5).join(' · '),
        ),
      ),
    ),
    was.shut.length > 0 &&
      connectPart(
        '열지 않은 것',
        '일을 시키면 그때 열어요',
        was.shut.map((s) => walkLine(0, s.name, WALK_SHUT[s.why])),
      ),
  );
}
