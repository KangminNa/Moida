// 프로젝트 추가 창 (docs/허브.md 5d-7장): GitHub에서 고르기 · 주소로 가져오기 · 내 컴퓨터 폴더. app.js보다 먼저 읽힌다.
// core의 github{account{state, code, error}, repos[{name, closed, about, at, here}], loading, more, error, home, get{name, to, own, step, percent, error, free, folder, projectId, note}}를
// 그리고, 누른 것은 github{do: look · login · cancelLogin · home · folder · open · get · url · cancel · clear}로 보낸다.
// 웹에서 고른 것도 여기에 보인다(5d-8장). 받아도 되는지 묻는 카드는 waits.js.
// 로그인은 GitHub의 공식 CLI가 이 컴퓨터에 둔다: 토큰은 이 화면으로 오지 않는다
const ADD_TABS = ['GitHub', '주소로 가져오기', '내 컴퓨터 폴더'];
const ADD_LOGIN = 'https://github.com/login/device';
const ADD = {
  open: false,
  tab: ADD_TABS[0],
  /** 고른 저장소 */
  pick: null,
  /** 마지막에 받으라고 한 것 (다른 이름으로 다시 받을 때) */
  last: null,
};
let addFinding = null;
let addAddress = null;

const addFolder = (path) => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

// biome-ignore lint/correctness/noUnusedVariables: jobs.js · place.js가 부른다
function addOpen() {
  Object.assign(ADD, { open: true, pick: null });
  send({ type: 'github', do: 'look' });
  render();
}

/** 창을 닫는다. 받는 중이면 뒤에서 계속 받는다 */
function addClose() {
  const g = state.github;
  if (g?.account.state === 'waiting' || g?.account.state === 'installing')
    send({ type: 'github', do: 'cancelLogin' });
  if (g?.get?.step === 'done' || g?.get?.step === 'failed') send({ type: 'github', do: 'clear' });
  ADD.open = false;
  render();
}

/** 받은 폴더에서 새 작업 */
function addEnter(folder) {
  PLACE.folder = folder;
  addClose();
  tabOpen(null, 'code');
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function addTake(msg) {
  const was = state.github?.get?.step;
  state.github = msg;
  const { get } = msg;
  if (ADD.open && get?.step === 'done' && was !== 'done' && !get.note) addEnter(get.folder);
}

function addGet(wish) {
  ADD.last = wish;
  send({ type: 'github', ...wish });
}

/** 언제 올렸나 */
function addAgo(at) {
  const min = Math.floor((Date.now() - Date.parse(at ?? '')) / 60_000);
  if (Number.isNaN(min)) return '';
  if (min < 60) return min < 1 ? '방금' : `${min}분 전`;
  if (min < 1440) return `${Math.floor(min / 60)}시간 전`;
  const days = Math.floor(min / 1440);
  if (days < 7) return `${days}일 전`;
  if (days < 30) return days < 14 ? '지난주' : `${Math.floor(days / 7)}주 전`;
  if (days < 365) return days < 60 ? '지난달' : `${Math.floor(days / 30)}개월 전`;
  return `${Math.floor(days / 365)}년 전`;
}

/** 창 안의 단추. key는 다시 그려도 포커스를 지킬 이름 */
const addButton = (key, label, onclick, main = false, more = {}) =>
  h(
    'button',
    {
      class: main ? 'btn accent small' : 'btn soft small',
      type: 'button',
      'data-add': key,
      onclick,
      ...more,
    },
    label,
  );

const addFoot = (...kids) => h('div', { class: 'add-foot' }, kids);

/** 받을 위치와 바꾸기. name이 없으면 폴더까지만 */
function addWhere(name) {
  const { home } = state.github;
  const at = name ? `${home.replace(/[\\/]$/, '')}/${name}` : home;
  return h(
    'span',
    { class: 'add-where' },
    '받을 위치 ',
    h('code', { title: at }, at),
    h(
      'button',
      {
        class: 'text',
        type: 'button',
        'data-add': 'home',
        onclick: () => send({ type: 'github', do: 'home' }),
      },
      '바꾸기',
    ),
  );
}

const addSay = (title, ...kids) => h('div', { class: 'add-say' }, h('b', null, title), kids);
const addBad = (text) => text && h('p', { class: 'bad', role: 'alert' }, text);

function addLogin(account) {
  const { code, error } = account;
  const cancel = addButton('cancelLogin', '취소', () =>
    send({ type: 'github', do: 'cancelLogin' }),
  );
  if (account.state === 'checking') return [addSay('GitHub 로그인을 확인하는 중…'), addFoot()];
  if (account.state === 'installing')
    return [
      addSay('GitHub 로그인 도구를 받는 중…', h('p', null, '처음 한 번만 받아요')),
      addFoot(cancel),
    ];
  if (account.state === 'waiting')
    return [
      addSay(
        'GitHub에 로그인해 주세요',
        h(
          'p',
          null,
          code ? '브라우저에서 아래 코드를 넣으면 저장소 목록이 보여요' : '로그인 코드를 받는 중…',
        ),
        code && h('code', { class: 'add-code' }, code),
        code && h('p', { class: 'small', role: 'status' }, '로그인을 기다리는 중…'),
      ),
      addFoot(
        h('span', null, '로그인은 이 컴퓨터에만 저장돼요'),
        cancel,
        code && addButton('browser', '브라우저 열기', () => openUrl(ADD_LOGIN), true),
      ),
    ];
  return [
    addSay(
      'GitHub에 로그인해 주세요',
      h('p', null, '로그인하면 내 저장소를 골라 가져올 수 있어요'),
      addBad(error),
    ),
    addFoot(
      h('span', null, '로그인은 이 컴퓨터에만 저장돼요'),
      addButton('login', 'GitHub 로그인', () => send({ type: 'github', do: 'login' }), true),
    ),
  ];
}

function addRow(r) {
  const on = ADD.pick === r.name;
  return h(
    'div',
    { class: on ? 'add-row on' : 'add-row' },
    h(
      'button',
      {
        type: 'button',
        class: 'add-pick',
        'data-add': `repo:${r.name}`,
        'aria-pressed': on ? 'true' : 'false',
        onclick: () => {
          ADD.pick = r.name;
          render();
        },
      },
      h('span', null, h('b', null, r.name), h('i', null, r.closed ? '비공개' : '공개')),
      h('small', null, r.here ? '이 컴퓨터에 있어요' : r.about || '설명 없음'),
    ),
    r.here
      ? h(
          'button',
          {
            class: 'text',
            type: 'button',
            'aria-label': `${r.name} 열기`,
            'data-add': `open:${r.name}`,
            onclick: () => addGet({ do: 'open', folder: r.here }),
          },
          '열기',
        )
      : h('time', null, addAgo(r.at)),
  );
}

function addRepos(g) {
  addFinding ??= h('input', {
    type: 'search',
    placeholder: '저장소 찾기',
    'aria-label': '저장소 찾기',
    spellcheck: 'false',
    oninput: () => render(),
  });
  const words = addFinding.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (r) => words.every((w) => `${r.name} ${r.about}`.toLowerCase().includes(w));
  const rows = g.repos.filter(fits);
  const picked = rows.find((r) => r.name === ADD.pick);
  const none = g.loading
    ? '불러오는 중…'
    : g.repos.length === 0
      ? '볼 수 있는 저장소가 없어요'
      : '찾는 저장소가 없어요. 주소로도 가져올 수 있어요';
  return [
    h('label', { class: 'find' }, icon('search', 15), addFinding),
    h(
      'div',
      { class: 'add-list', 'data-keep': 'add-list' },
      addBad(g.error),
      rows.map(addRow),
      rows.length === 0 && !g.error && h('div', { class: 'empty' }, none),
      rows.length > 0 &&
        g.more &&
        h('div', { class: 'empty' }, '최근 300개까지 보여요. 없으면 주소로 가져와 주세요'),
    ),
    addFoot(
      picked?.here
        ? h('code', { title: picked.here }, picked.here)
        : addWhere(picked && addFolder(picked.name)),
      picked?.here
        ? addButton('go', '열기', () => addGet({ do: 'open', folder: picked.here }), true)
        : addButton('go', '가져오기', () => addGet({ do: 'get', repo: picked.name }), true, {
            disabled: !picked,
          }),
    ),
  ];
}

function addByAddress() {
  const go = () => {
    const url = addAddress.value.trim();
    if (url) addGet({ do: 'url', url });
  };
  addAddress ??= h('input', {
    class: 'field',
    type: 'text',
    placeholder: 'https:// 또는 git@',
    'aria-label': '저장소 주소',
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: () => render(),
    onkeydown: (e) => {
      if (e.key === 'Enter' && !e.isComposing) go();
    },
  });
  return [
    h(
      'div',
      { class: 'add-form' },
      h('b', null, '저장소 주소'),
      addAddress,
      h('p', null, 'GitLab 같은 다른 곳의 저장소도 받아요. 비공개면 이 컴퓨터의 git 로그인을 써요'),
    ),
    addFoot(
      addWhere(null),
      addButton('go', '가져오기', go, true, { disabled: !addAddress.value.trim() }),
    ),
  ];
}

const addLocal = () => [
  addSay(
    '이미 받아 둔 폴더를 열어요',
    h('p', null, '고른 폴더 안의 파일과 명령 실행을 허용해요. 위험한 명령은 그때마다 물어요'),
  ),
  addFoot(addButton('go', '폴더 고르기', () => addGet({ do: 'folder' }), true)),
];

/** 받는 동안의 단계들 */
function addSteps(get) {
  const steps = [
    !get.own && ['check', '저장소 확인'],
    !get.own && ['receive', get.step === 'receive' ? `코드 받는 중 ${get.percent}%` : '코드 받기'],
    ['allow', '이 폴더에서 일할 수 있게 허용'],
    ['register', 'Moida에 프로젝트로 등록'],
  ].filter(Boolean);
  const now = steps.findIndex(([key]) => key === get.step);
  return h(
    'ol',
    { class: 'add-steps' },
    steps.map(([, label], n) =>
      h(
        'li',
        {
          class: n < now ? 'past' : n === now ? 'now' : null,
          'aria-current': n === now ? 'step' : null,
        },
        h(
          'span',
          null,
          n < now ? icon('check', 14, 2.4) : n === now && h('i', { class: 'dot spin' }),
        ),
        label,
      ),
    ),
  );
}

function addGetting(get) {
  const clear = () => send({ type: 'github', do: 'clear' });
  const where = get.to && h('code', { title: get.to }, get.to);
  if (get.step === 'failed')
    return [
      addSay(get.name ? `${get.name} 가져오지 못했어요` : '가져오지 못했어요', addBad(get.error)),
      addFoot(
        where,
        addButton('clear', '돌아가기', clear, !get.free),
        get.free &&
          addButton('go', `${get.free}로 받기`, () => addGet({ ...ADD.last, as: get.free }), true),
      ),
    ];
  if (get.step === 'done')
    return [
      addSay(`${get.name} 준비됐어요`, get.note && h('p', null, get.note)),
      addFoot(
        where,
        addButton('go', '작업 시작', () => addEnter(get.folder), true),
      ),
    ];
  if (get.step === 'ask')
    return [
      h('div', { class: 'add-ask' }, webAddAsk()),
      addFoot(addButton('cancel', '취소', () => send({ type: 'github', do: 'cancel' }))),
    ];
  return [
    h(
      'div',
      { class: 'add-say' },
      h('b', null, `${get.name} ${get.own ? '여는 중' : '가져오는 중'}`),
      !get.own && h('progress', { max: 100, value: get.percent, 'aria-label': `${get.name} 받기` }),
      addSteps(get),
    ),
    addFoot(
      where,
      (get.step === 'check' || get.step === 'receive') &&
        addButton('cancel', '취소', () => send({ type: 'github', do: 'cancel' })),
    ),
  ];
}

function addBody() {
  const g = state.github;
  if (!g) return addLogin({ state: 'checking' });
  if (g.get) return addGetting(g.get);
  if (ADD.tab === ADD_TABS[1]) return addByAddress();
  if (ADD.tab === ADD_TABS[2]) return addLocal();
  return g.account.state === 'in' ? addRepos(g) : addLogin(g.account);
}

/** 누르던 단추의 이름: 다시 그린 뒤 그 단추로 포커스를 돌린다 */
let addAt = null;

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function addView() {
  if (!ADD.open) return null;
  addAt = document.activeElement?.dataset?.add ?? null;
  return h(
    'div',
    {
      class: 'add-back',
      onclick: (e) => {
        if (e.target === e.currentTarget) addClose();
      },
    },
    h(
      'section',
      {
        class: 'add-box',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': '프로젝트 추가',
        tabindex: '-1',
      },
      h(
        'header',
        null,
        h('h2', null, '프로젝트 추가'),
        iconButton('x', '닫기', addClose, { 'data-add': 'close' }),
      ),
      h(
        'nav',
        { 'aria-label': '가져올 곳' },
        ADD_TABS.map((name) =>
          h(
            'button',
            {
              type: 'button',
              'data-add': `tab:${name}`,
              'aria-current': name === ADD.tab ? 'true' : null,
              disabled: Boolean(state.github?.get),
              onclick: () => {
                ADD.tab = name;
                render();
              },
            },
            name,
          ),
        ),
      ),
      addBody(),
    ),
  );
}

/** 창이 떠 있는 동안 포커스는 창 안에 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function addSettle() {
  const box = document.querySelector('.add-box');
  if (!box || box.contains(document.activeElement)) return;
  const same = [...box.querySelectorAll('[data-add]')].find((b) => b.dataset.add === addAt);
  (same && !same.disabled ? same : box).focus({ preventScroll: true });
}

/** 다시 그려도 커서를 지킬 칸인가 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const addTyping = (el) => el !== null && (el === addFinding || el === addAddress);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.isComposing && document.querySelector('.add-box')) addClose();
});
