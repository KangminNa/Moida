// 허브 앱 화면 (docs/허브.md 5d-2 · 8d장). 왼쪽 작업 목록(jobs.js) · 가운데 대화(talk.js) · 오른쪽 자리(side.js). core(AppBridge)가 보낸 상태를 그리고, 사람이 누른 것을 돌려보낸다.
// 통로: Tauri가 있으면 이벤트 'hub'와 명령 'hub_send'(H1b), 없으면 개발용 preview 서버(SSE + POST).
// 글은 모두 textContent로 넣는다 (페이지 · 스크립트에서 온 글이 섞인다)

const ICONS = {
  browser:
    '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z"/>',
  files:
    '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  shell:
    '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M7.5 10l2.5 2-2.5 2M12.5 14.5h4"/>',
  desktop: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M9 19.5h6M12 16v3.5"/>',
  out: '<path d="M13.5 4.5h6v6M19.5 4.5l-8 8M17.5 13.5v4a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h4"/>',
  check: '<path d="M5.5 12.5l4 4 9-9"/>',
  chat: '<path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z"/>',
  x: '<path d="M7 7l10 10M17 7L7 17"/>',
  pause: '<path d="M9 6.5v11M15 6.5v11"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
  sync: '<path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3M4.5 12a7.5 7.5 0 0 1 12.8-5.3"/><path d="M17.5 3.5v3.3h-3.3M6.5 20.5v-3.3h3.3"/>',
  up: '<path d="M12 19V5.5M6.5 11L12 5.5l5.5 5.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
};
/** 손 (브라우저는 H4f부터 화면 손이 다룬다) */
const HANDS = { files: '파일', shell: '셸', desktop: '화면' };
const OUTCOME = {
  done: ['done', 'check'],
  failed: ['fail', 'x'],
  stopped: ['mute', 'stop'],
  declined: ['fail', 'x'],
};

const state = {
  status: null,
  grants: [],
  waits: [],
  shares: [],
  asks: [],
  /** 답장 지켜보기 (V5b): 지켜보는 대화들과 답마다의 입력 칸 */
  watches: [],
  answers: new Map(),
  run: null,
  today: [],
  /** 오래 도는 명령 · 되돌릴 사본 (H3b) */
  procs: [],
  undos: [],
  /** 이 컴퓨터의 준비 (T4): {desktop, l2}. 브라우저는 화면 손이 다룬다 (H4f) */
  ready: null,
  /** 이 컴퓨터의 세션 (T6): {tools, recent, busy, last} */
  sessions: null,
  /** 지난 세션 붙이기 (F1). 러너가 없는 빌드면 null */
  share: null,
  /** 켜기를 눌러 안내를 보는 중 */
  shareAsk: false,
  /** 쓰던 도구에서 Moda에게 맡기기 (A2) */
  handoff: null,
  handoffAsk: null,
  /** Claude Code 비밀값 가리기 {on, error} */
  mask: null,
  /** 직접 연 세션 (5p-3): {on, busy, tools, error, items[{key, tool, folder, state, at}]} */
  direct: null,
  page: null,
  /** 최근에 붙인 것에서 펼친 질문 · 빼기를 누른 회차 (F3) */
  shareOpen: null,
  shareDrop: null,
  /** 저절로 모으기를 처음 켤 때 범위(지금부터 · 전부)를 고르는 중 (B1) */
  autoPick: false,
  /** macOS의 OS 권한 (H4b): {accessibility, events, screen} */
  osPerm: null,
  fence: null,
  /** 연 작업의 대화 (5d-2): {chatId, state, lines, error, message} */
  job: null,
  /** 보고 있는 종류와, 종류마다 열어 둔 작업 */
  kind: 'code',
  at: { code: null, desktop: null },
  /** job · settings */
  view: 'job',
  /** 할 수 있는 일 (T8c): [{name, summary, hands}] */
  commands: [],
  /** 미리 보기 (H4h): 쓰기를 하지 않고 누를 곳만 보여 준다. skipped는 미리 본 동작 수 */
  preview: { on: false, skipped: 0 },
  buddyPrefs: null,
  /** 처음 준비에서 보고 있는 단계 (2 · 3) */
  step: 2,
  /** 빠른 입력의 단축키를 잡지 못했으면 true (5p-5) */
  barFailed: false,
  /** 멈춤 단축키를 잡지 못했으면 true (H4h) */
  keysFailed: false,
  confirms: new Map(),
  /** 설정에서 보는 탭 */
  tab: '연결',
  /** 작업 목록 (HubWorks): {items, loaded, error} */
  works: null,
  todos: null,
  /** O.D가 보이는 것: 머리 줄의 '일하는 중 · 2건' */
  buddy: null,
  /** 대화를 끝으로 넘길 차례 */
  follow: false,
  tick: null,
  /** core의 로그인 상태 (H1b): needed · waiting · done */
  login: null,
  site: '',
};

/** 요소 만들기: 속성(on* 함수는 이벤트)과 자식(글 · 요소) */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(4))
    if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}

/** 우리 아이콘만 (고정 문자열). 페이지 글은 여기 오지 않는다 */
function icon(name, size = 18, width = 1.7) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': width,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(k, String(v));
  svg.innerHTML = ICONS[name] ?? '';
  return svg;
}

const send = connect();

function connect() {
  const tauri = window.__TAURI__;
  if (tauri?.event && tauri?.core) {
    const send = (msg) => tauri.core.invoke('hub_send', { line: JSON.stringify(msg) });
    tauri.event.listen('hub', (e) => take(String(e.payload))).then(() => send({ type: 'hello' }));
    return send;
  }
  const token = new URLSearchParams(location.hash.slice(1)).get('t') ?? '';
  const events = new EventSource(`/events?t=${encodeURIComponent(token)}`);
  events.onmessage = (e) => take(e.data);
  return (msg) =>
    fetch('/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-token': token },
      body: JSON.stringify(msg),
    });
}

function take(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.type === 'status') {
    if (msg.paused !== state.status?.paused) placeStale();
    state.status = msg;
  }
  if (msg.type === 'grants') {
    placeStale();
    for (const key of ['grants', 'waits', 'shares', 'asks'])
      state[key] = Array.isArray(msg[key]) ? msg[key] : [];
  }
  if (msg.type === 'run') state.run = msg.run;
  if (msg.type === 'today') state.today = Array.isArray(msg.items) ? msg.items : [];
  if (msg.type === 'confirm') state.confirms.set(msg.id, msg);
  if (msg.type === 'confirmDone') state.confirms.delete(msg.id);
  if (msg.type === 'login') {
    if (msg.state === 'waiting') state.step = 2;
    state.login = msg;
  }
  if (msg.type === 'procs') state.procs = Array.isArray(msg.items) ? msg.items : [];
  if (msg.type === 'undos') state.undos = Array.isArray(msg.items) ? msg.items : [];
  if (msg.type === 'osPerm') state.osPerm = msg;
  if (msg.type === 'fence') state.fence = msg;
  if (msg.type === 'sessions') state.sessions = msg;
  if (msg.type === 'share') state.share = msg;
  if (msg.type === 'handoff') state.handoff = msg;
  if (msg.type === 'mask') state.mask = msg;
  if (msg.type === 'direct') state.direct = msg;
  if (msg.type === 'page') state.page = msg;
  if (msg.type === 'seat') state.seat = msg;
  if (msg.type === 'sheets') state.sheets = msg;
  if (msg.type === 'watches') {
    state.watches = Array.isArray(msg.items) ? msg.items : [];
    const live = new Set(state.watches.map((w) => w.draft?.id));
    for (const id of [...state.answers.keys()]) if (!live.has(id)) state.answers.delete(id);
  }
  if (msg.type === 'answerReady' || msg.type === 'grantAsk') state.view = 'job';
  if (msg.type === 'skip') state.skip = msg;
  if (msg.type === 'claude') state.claude = msg;
  if (msg.type === 'buddyPrefs')
    state.buddyPrefs = {
      show: msg.show === true,
      thoughts: msg.thoughts === true,
      stay: msg.stay === true,
      bar: typeof msg.bar === 'string' ? msg.bar : null,
    };
  if (msg.type === 'ready') state.ready = msg;
  if (msg.type === 'job') {
    // 새로 시작한 작업은 보고 있던 종류의 것이 된다
    if (msg.chatId) state.at[state.kind] = msg.chatId;
    state.job = msg;
  }
  if (msg.type === 'jobPlace') placeTake(msg);
  if (msg.type === 'works') state.works = msg;
  if (msg.type === 'todos') state.todos = msg;
  if (msg.type === 'buddy') state.buddy = msg;
  if (msg.type === 'commands') state.commands = Array.isArray(msg.items) ? msg.items : [];
  if (msg.type === 'preview')
    state.preview = { on: msg.on === true, skipped: Number(msg.skipped) || 0 };
  if (msg.type === 'keys') {
    state.keysFailed = msg.ok === false;
    state.barFailed = msg.bar === false;
  }
  // 웹에서 볼 주소 (5f): 앱 껍데기에서는 Rust가 사람의 브라우저로 열고, 개발 화면에서만 여기서 새 탭으로
  if (msg.type === 'web' && !window.__TAURI__?.core) openUrl(msg.url);
  render();
}

/** 바깥 주소는 시스템 브라우저로 (앱 껍데기에서는 Rust가 http(s)만 연다) */
function openUrl(url) {
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return;
  const tauri = window.__TAURI__;
  if (tauri?.core) tauri.core.invoke('hub_open', { url });
  else window.open(url, '_blank', 'noopener');
}
/** 웹에서 보기 (5f): 사람이 쓰는 브라우저로 이 컴퓨터의 화면이나 그 세션을 연다. 주소는 core가 만든다 */
function openWeb(chatId = null) {
  if (state.status?.web) send({ type: 'web', ...(typeof chatId === 'string' ? { chatId } : {}) });
}

/** 로그인 칸 (H1b): 서버 주소를 넣으면 core가 시스템 브라우저로 승인을 받는다 */
function loginView() {
  const l = state.login;
  const waiting = l?.state === 'waiting';
  const input = h('input', {
    class: 'field',
    type: 'url',
    placeholder: 'https://내 서버 주소',
    value: state.site || l?.site || '',
    disabled: waiting,
    'aria-label': '서버 주소',
    oninput: (e) => {
      state.site = e.target.value;
    },
  });
  const go = (e) => {
    e.preventDefault();
    let site = (state.site || input.value).trim();
    if (site && !/^https?:\/\//.test(site)) site = `https://${site}`;
    if (!/^https?:\/\/[^\s]+$/.test(site) || site.length > 300) return;
    state.site = site;
    send({ type: 'login', site });
  };
  return [
    h(
      'form',
      { class: 'body login', onsubmit: go },
      h(
        'div',
        { class: 'card' },
        stepMark(1),
        h('div', { class: 'h2' }, waiting ? '브라우저에서 승인 기다리는 중' : 'Moida에 연결'),
        h(
          'div',
          { class: 'note' },
          waiting
            ? '열린 브라우저에서 이 컴퓨터를 승인해 주세요'
            : '서버 주소를 넣으면 브라우저가 열려요',
        ),
        input,
        l?.error ? h('div', { class: 'note bad' }, l.error) : null,
      ),
    ),
    h(
      'div',
      { class: 'ft' },
      h(
        'button',
        { class: 'btn accent', type: 'button', disabled: waiting, onclick: go },
        waiting ? '기다리는 중…' : '로그인',
      ),
    ),
  ];
}

const two = (n) => String(n).padStart(2, '0');
const clock = (iso) => {
  const d = new Date(iso);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
const secondsLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 1000));
const image = (src, alt) =>
  typeof src === 'string' && src.startsWith('data:image/jpeg;base64,')
    ? h('img', { class: 'shot', src, alt })
    : null;

/** 지금 하는 일의 수 (이 컴퓨터의 Moda) */
function working() {
  const b = state.buddy;
  const seen = b?.mood === 'work' || b?.mood === 'hand' ? Number(b.moda) || 0 : 0;
  const jobs = (state.works?.items ?? []).filter((i) => i.state === 'working' && !i.queued);
  return Math.max(seen, jobs.length, state.run || talkBusy() ? 1 : 0);
}

function header(confirm) {
  const s = state.status;
  const count = working();
  let dot = 'ok';
  let line = '연결됨 · 쉬는 중';
  if (state.login && state.login.state !== 'done') [dot, line] = ['', '로그인 전'];
  else if (!s?.connected)
    [dot, line] = s?.refused === 'login' ? ['bad', '다시 로그인 필요'] : ['', '연결 중…'];
  else if (confirm) [dot, line] = ['on', '확인 기다리는 중'];
  else if (s.paused) [dot, line] = ['', '멈춤'];
  else if (state.run?.by) [dot, line] = ['on', `${state.run.by} 님이 쓰는 중`];
  else if (count > 0) [dot, line] = ['on', count > 1 ? `일하는 중 · ${count}건` : '일하는 중'];
  const busy = dot === 'on';
  return h(
    'header',
    { class: 'hd' },
    h('div', { class: busy ? 'face on' : 'face' }, OdPixel.face(1)),
    h(
      'div',
      { class: 'who' },
      h('div', { class: 'name' }, s?.name ?? 'Moida'),
      h('div', { class: 'sub', role: 'status' }, h('span', { class: `dot ${dot}` }), line),
    ),
  );
}

function confirmView(c) {
  const total = c.seconds ?? 60;
  const r = 15;
  const len = 2 * Math.PI * r;
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ring.setAttribute('width', '34');
  ring.setAttribute('height', '34');
  ring.setAttribute('viewBox', '0 0 34 34');
  ring.innerHTML = `<circle cx="17" cy="17" r="${r}" fill="none" stroke="var(--line)" stroke-width="3"/><circle cx="17" cy="17" r="${r}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-dasharray="${len.toFixed(1)}"/>`;
  const arc = ring.lastChild;
  const num = h('em', null);
  const note = h('div', { class: 'note' });
  // 1초마다 글과 링만 고친다 (다시 그리면 단추의 초점이 사라진다)
  state.tick = () => {
    const n = secondsLeft(c.deadline);
    num.textContent = String(n);
    note.textContent = `${n}초 뒤 막아요`;
    arc.setAttribute('stroke-dashoffset', (len * (1 - Math.min(n, total) / total)).toFixed(1));
  };
  state.tick();
  const answer = (ok, today) => () => {
    state.confirms.delete(c.id);
    send({ type: 'confirm', id: c.id, ok, today: today === true });
    render();
  };
  const fields = Array.isArray(c.fields) ? c.fields.slice(0, 6) : [];
  return [
    h(
      'div',
      { class: 'body', role: 'alertdialog', 'aria-label': '확인' },
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'ask' },
          h('div', { class: 'ring' }, ring, num),
          h('div', null, h('div', { class: 'h2' }, String(c.title ?? '')), note),
        ),
        h(
          'dl',
          { class: 'kv' },
          fields.flatMap((f) => {
            const value = String(f.value);
            const long = value.length > 400 || value.split('\n').length > 10;
            return [
              h('dt', null, String(f.label)),
              h('dd', { class: long ? 'long' : null, tabindex: long ? '0' : null }, value),
              long
                ? h(
                    'dd',
                    { class: 'more' },
                    `모두 ${value.length.toLocaleString()}자 · 아래로 넘겨 보기`,
                  )
                : null,
            ];
          }),
        ),
        image(c.shot, '지금 화면'),
      ),
    ),
    c.today
      ? h(
          'button',
          { class: 'btn soft small ask-today', type: 'button', onclick: answer(true, true) },
          '진행하고 이 폴더에서는 오늘 묻지 않기',
        )
      : null,
    h(
      'div',
      { class: 'ft' },
      h(
        'button',
        { class: 'btn soft', type: 'button', autofocus: true, onclick: answer(false) },
        '막기',
      ),
      h('button', { class: 'btn accent', type: 'button', onclick: answer(true) }, '진행'),
    ),
  ];
}

/** 준비 카드 (T4): 이 컴퓨터에서 Moda가 쓸 수 있는 것. */
function readyView() {
  const r = state.ready;
  if (!r) return null;
  const l2 = { local: '이 컴퓨터의 claude', server: '서버가 대신', none: '없음 · 정한 단계만' }[
    r.l2
  ];
  const rows = [
    [
      'desktop',
      '화면 손',
      r.desktop ? '앱 · 브라우저 읽기 · 누르기' : 'Windows · macOS만',
      r.desktop,
    ],
    ['shell', '빠른 모델', l2 ?? '확인 중', r.l2 !== 'none'],
  ];
  // 모두 갖춰졌으면 말하지 않는다
  if (rows.every((x) => x[3])) return null;
  return [
    h('div', { class: 'lab' }, '준비'),
    h(
      'div',
      { class: 'card grants' },
      rows.map(([ic, name, what, on]) =>
        h(
          'div',
          { class: 'gl' },
          h('div', { class: 'ico' }, icon(ic, 16)),
          h('div', { class: 'w' }, h('div', null, name), h('div', null, what)),
          h('span', { class: on ? 'chip' : 'chip r' }, on ? '있음' : '없음'),
        ),
      ),
    ),
  ];
}

/** 미리 보기 (H4h): 쓰기를 하지 않고 누를 곳만 보여 준다 */
function previewCard() {
  const on = state.preview.on;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, '미리 보기'),
        h('div', { class: 'long' }, '켜 두면 Moda가 누를 곳만 보여 주고 실제로 바꾸지 않아요'),
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': on ? 'true' : 'false',
        'aria-label': on ? '미리 보기 끄기' : '미리 보기 켜기',
        onclick: () => send({ type: 'preview', on: !on }),
      }),
    ),
  );
}

/** macOS 권한 카드 (H4b). 꺼진 것이 있을 때만. 켜기는 시스템 설정에서 이 컴퓨터의 사람만 */
function osPermView() {
  const p = state.osPerm;
  if (!p || (p.accessibility && p.events && p.screen)) return null;
  const row = (name, on, what, pane) =>
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('lock', 16)),
      h('div', { class: 'w' }, h('div', null, name), h('div', null, what)),
      on
        ? h('span', { class: 'chip' }, '켜짐')
        : h(
            'button',
            { class: 'btn', type: 'button', onclick: () => send({ type: 'osPermOpen', pane }) },
            '설정 열기',
          ),
    );
  return h(
    'div',
    { class: 'card grants' },
    row('손쉬운 사용', p.accessibility && p.events, '앱 읽기 · 누르기 · 키', 'accessibility'),
    row('화면 기록', p.screen, '창 찍기', 'screen'),
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, 'macOS 권한'),
        h('div', null, '목록에서 켜져 있는데도 꺼짐이면 다시 맞추기 (새 판은 다른 앱으로 보여요)'),
      ),
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => send({ type: 'osPermReset' }) },
        '다시 맞추기',
      ),
      h(
        'button',
        { class: 'btn accent', type: 'button', onclick: () => send({ type: 'osPermAsk' }) },
        '권한 켜기',
      ),
    ),
  );
}

/** 빌드 · 테스트의 격리 (8f-2장). 꺼져 있으면 까닭을 보인다. 끄는 단추는 없다 */
function fenceView() {
  const f = state.fence;
  if (!f) return null;
  const what = f.on
    ? '저장소 밖의 파일과 인터넷을 쓰지 못해요'
    : `${f.why ?? '켜지 못했어요'}. 빌드 · 테스트마다 물어요`;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('lock', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, '빌드 · 테스트 격리'),
        h('div', { class: 'long' }, what),
      ),
      h('span', { class: f.on ? 'chip' : 'chip r' }, f.on ? '켜짐' : '꺼짐'),
    ),
  );
}

function grantsView() {
  const list = state.grants.map((g) =>
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon(g.hand, 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, g.target || '(전체)'),
        h('div', null, `${HANDS[g.hand] ?? g.hand}${g.localOff ? ' · 이 컴퓨터에서 끔' : ''}`),
      ),
      h(
        'span',
        { class: g.mode === 'write' ? 'chip' : 'chip r' },
        g.mode === 'write' ? '쓰기' : '읽기',
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': g.localOff ? 'false' : 'true',
        'aria-label': `${g.target || HANDS[g.hand]} ${g.localOff ? '켜기는 웹에서' : '끄기'}`,
        onclick: () => (g.localOff ? openWeb() : send({ type: 'grantOff', grantId: g.id })),
      }),
    ),
  );
  return [
    h(
      'div',
      { class: 'body', 'data-keep': 'grants' },
      waitCards(),
      askCards(),
      osPermView(),
      h(
        'div',
        { class: 'card grants' },
        list.length ? list : h('div', { class: 'empty' }, '받은 권한 없음'),
      ),
      fenceView(),
      shareRows(),
      readyView(),
      seatView(),
      pageView(),
      previewCard(),
      sheetsView(),
      // 멈춤 단축키를 잡지 못했으면 (H4h) 트레이로 멈추는 길을 알린다
      state.keysFailed &&
        h('div', { class: 'note bad' }, '단축키를 잡지 못했어요. 트레이에서 멈춰 주세요'),
      h('div', { class: 'hint' }, icon('lock', 14), '비밀번호 칸은 늘 사람이 넣어요'),
    ),
    h(
      'div',
      { class: 'ft' },
      h(
        'button',
        { class: 'btn soft', type: 'button', onclick: openWeb, disabled: !state.status?.web },
        icon('out', 15),
        '웹에서 권한 주기',
      ),
      h(
        'button',
        {
          class: 'btn soft',
          type: 'button',
          onclick: () => send({ type: 'pause', paused: !state.status?.paused }),
        },
        icon('pause', 16, 2),
        state.status?.paused ? '다시 켜기' : '이 컴퓨터 잠시 멈추기',
      ),
      h(
        'button',
        { class: 'btn soft', type: 'button', onclick: () => send({ type: 'logout' }) },
        '로그아웃',
      ),
    ),
  ];
}

/** 덮어쓰기 전 사본 (H3b). 되돌리기는 이 화면에서만 */
function undosView() {
  const time = (at) => {
    const d = new Date(at);
    return Number.isNaN(d.getTime())
      ? ''
      : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const list = state.undos.map((u) =>
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('files', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, u.path.split('/').at(-1)),
        h('div', null, `${time(u.at)} · ${u.path}`),
      ),
      h(
        'button',
        { class: 'btn soft', type: 'button', onclick: () => send({ type: 'undo', id: u.id }) },
        '되돌리기',
      ),
    ),
  );
  return [
    h(
      'div',
      { class: 'body' },
      h(
        'div',
        { class: 'card grants' },
        list.length ? list : h('div', { class: 'empty' }, '덮어쓴 파일 없음'),
      ),
      h('div', { class: 'hint' }, icon('lock', 14), '덮어쓰기 전 사본은 7일 남아요'),
    ),
  ];
}

/** 설정을 연다 (연결 · 권한 · 되돌리기) */
function settingsOpen(tab) {
  state.view = 'settings';
  state.tab = tab;
  render();
}

function settingsView() {
  const views = { 연결: linksView, 권한: grantsView, 되돌리기: undosView };
  return [
    h(
      'div',
      { class: 'hd2' },
      h(
        'div',
        { class: 'tabs', role: 'tablist', 'aria-label': '설정' },
        Object.keys(views).map((t) =>
          h(
            'button',
            {
              class: 'tab',
              type: 'button',
              role: 'tab',
              'aria-selected': state.tab === t ? 'true' : 'false',
              onclick: () => settingsOpen(t),
            },
            t,
          ),
        ),
      ),
      h(
        'div',
        { class: 'hd2-acts' },
        setupButton('닫기', () => {
          state.view = 'job';
          render();
        }),
      ),
    ),
    views[state.tab](),
  ];
}

/** 읽던 자리: 칸마다 [data-keep]의 스크롤 */
function keepScroll(app) {
  const kept = new Map();
  for (const el of app.querySelectorAll('[data-keep]'))
    kept.set(el.dataset.keep, {
      top: el.scrollTop,
      end: el.scrollHeight - el.scrollTop - el.clientHeight < 60,
    });
  return () => {
    for (const el of app.querySelectorAll('[data-keep]')) {
      const was = kept.get(el.dataset.keep);
      const talk = el.dataset.keep === 'talk';
      // 대화는 끝을 보고 있었으면 새 줄을 따라간다
      const follow = talk && (!was || was.end || state.follow);
      el.scrollTop = follow ? el.scrollHeight : (was?.top ?? 0);
      if (talk) state.follow = false;
    }
  };
}

function render() {
  const app = document.getElementById('app');
  // 계속 쓰는 입력 칸(맡기기 T7)은 다시 그린 뒤에도 포커스 · 커서를 지킨다.
  // 새 화면을 만들며 칸이 옮겨지면 포커스가 빠지므로 만들기 전에 적어 둔다
  const focused = document.activeElement;
  const range =
    focused?.tagName === 'TEXTAREA' || setupTyping(focused) || todoTyping(focused)
      ? [focused.selectionStart, focused.selectionEnd]
      : null;
  const confirm = [...state.confirms.values()][0] ?? null;
  state.tick = null;
  const out = (state.login && state.login.state !== 'done') || state.status?.refused === 'login';
  const first = !out && state.claude?.first?.open;
  const restore = keepScroll(app);
  const wide = !out && !first;
  app.className = wide ? 'wide' : 'panel';
  const middle = () =>
    confirm
      ? h('section', { class: 'c narrow' }, confirmView(confirm))
      : state.view === 'settings'
        ? h('section', { class: 'c settings' }, settingsView())
        : h('section', { class: 'c' }, talkHead(), talkView());
  const kids = wide
    ? [leftView(confirm), middle(), state.view === 'job' && sideView()]
    : [header(confirm), out ? loginView() : confirm ? confirmView(confirm) : stepsView()];
  app.replaceChildren(...kids.flat(3).filter(Boolean));
  restore();
  if (talkInput?.isConnected) talkGrow();
  if (range && app.contains(focused)) {
    focused.focus();
    focused.setSelectionRange(...range);
  }
  for (const box of app.querySelectorAll('.talk-lines')) box.scrollTop = box.scrollHeight;
  watchWorks(out);
}

/** 작업 목록이 보이는 동안만 core가 서버에 묻는다. 로그아웃하면 core가 그만두므로 다시 붙으면 새로 알린다 */
let worksOpen = false;
function watchWorks(out) {
  const open = !out && document.visibilityState === 'visible';
  if (open === worksOpen) return;
  worksOpen = open;
  send({ type: 'works', open });
}

/** 창이 보이는 동안만 core가 화면을 찍는다 */
function watch() {
  send({ type: 'watch', open: document.visibilityState === 'visible' });
  render();
}
document.addEventListener('visibilitychange', watch);
setInterval(() => {
  if (state.tick) state.tick();
}, 1000);
watch();
