// 자동화 화면 (docs/허브.md 8r장): 이 컴퓨터에서 저절로 하는 일의 목록 · 지난 실행 · 보내기 직전에 멈춰 둔 일. app.js보다 먼저 읽힌다.
// core의 autos{can, items, busy, error} · held{items} · startup{on, can, error}를 그리고 auto · held · startup으로 돌려보낸다.
// 만들고 고치는 칸은 두지 않는다: 대화에서 말로 한다
let autoOn = null;
let autoInput = null;
/** 말로 바꾸기 칸의 글을 보낼 곳. 그릴 때마다 지금 보는 것으로 */
let autoSends = () => {};

const AUTO_DAYS = ['', '월', '화', '수', '목', '금', '토', '일'];
const AUTO_END = {
  done: '끝났어요',
  nothing: '새것이 없었어요',
  held: '보내기 직전에서 멈췄어요',
  failed: '끝내지 못했어요',
  skipped: '건너뛰었어요',
};
const AUTO_MARK = { done: 'ok', nothing: 'ok', held: 'ask', failed: 'bad' };
const AUTO_DOING = {
  queued: '곧 시작해요',
  running: '하는 중이에요',
  waiting: '답을 기다려요',
};
const AUTO_TRY = ['평일 9시마다 새 공지를 읽고 정리해 줘', '매주 금요일 5시에 주간 보고를 써 줘'];

const autoItems = () => state.autos?.items ?? [];
const heldItems = () => state.held?.items ?? [];
const autoOf = (chatId) => autoItems().find((i) => i.chatId !== null && i.chatId === chatId);
const heldOf = (chatId) => heldItems().find((i) => i.chatId === chatId);
const autoTell = (what, i) => send({ type: 'auto', do: what, id: i.id, version: i.version });

/** 오늘 9:02 · 12월 25일 */
function autoDay(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = d.toDateString() === new Date().toDateString();
  return today ? `오늘 ${clock(iso)}` : `${d.getMonth() + 1}월 ${d.getDate()}일`;
}

/** 언제: 목록에는 짧게, 가운데에는 풀어서 */
function autoWhen(i, full = false) {
  if (i.trigger === 'arrive') return '새것이 오면';
  if (i.trigger !== 'time') return '손으로';
  if (i.mode === 'hourly') return `${i.everyHours}시간마다`;
  if (i.mode === 'minutely') return `${i.everyMinutes}분마다`;
  if (i.mode === 'once') return i.runAt ? `${autoDay(i.runAt)} 한 번` : '한 번';
  const at = `${Math.floor((i.atMinute ?? 0) / 60)}:${two((i.atMinute ?? 0) % 60)}`;
  const days = i.weekdays.join('');
  if (days === '1234567') return `매일 ${at}`;
  if (days === '12345') return `평일 ${at}`;
  const names = i.weekdays.map((d) => AUTO_DAYS[d]);
  return full
    ? `매주 ${names.length === 1 ? `${names[0]}요일` : names.join(' · ')} ${at}`
    : `${names.join('')} ${at}`;
}

function autoGrace(minutes) {
  if (minutes < 60) return `${minutes}분`;
  return minutes % 1440 === 0 && minutes > 1440
    ? `${minutes / 1440}일`
    : `${Math.round(minutes / 60)}시간`;
}

/** 목록의 [점, 둘째 줄] */
function autoNow(i) {
  const held = heldOf(i.chatId);
  if (held) return ['ask', heldTitle(held)];
  if (i.doing) return [i.doing === 'waiting' ? 'ask' : 'spin', AUTO_DOING[i.doing] ?? ''];
  const [last] = i.runs;
  if (last)
    return [
      i.enabled ? (AUTO_MARK[last.outcome] ?? '') : '',
      `${autoDay(last.slot)} · ${last.note || AUTO_END[last.outcome] || ''}`,
    ];
  return ['', i.enabled && i.nextAt ? '아직 하지 않았어요' : ''];
}

/** 고른 자동화. 없어졌으면 멈춰 둔 것부터 */
function autoPicked() {
  const items = autoItems();
  return items.find((i) => i.id === autoOn) ?? items.find((i) => heldOf(i.chatId)) ?? items[0];
}

// biome-ignore lint/correctness/noUnusedVariables: frame.js가 부른다
function autoOpen(id = null) {
  if (id) autoOn = id;
  teachOn = null;
  state.view = 'autos';
  // 목록이 왼쪽에 있다
  if (look.left) render();
  else lookSet({ left: true });
}

/** 새로 만들기: 새 작업에서 말로 */
function autoMake(text = '') {
  tabFresh();
  talkField().value = `자동화로 만들어 줘: ${text}`;
  render();
  talkInput.focus();
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function autoNav() {
  const picked = teachOn ? null : autoPicked();
  return h(
    'nav',
    { class: 'nav', 'data-keep': 'autos', 'aria-label': '자동화 목록' },
    state.autos?.can && jobHead('자동화', '자동화 만들기', () => autoMake()),
    autoItems().map((i) => {
      const [dot, line] = autoNow(i);
      const on = i === picked;
      return h(
        'button',
        {
          class: on ? 'code-job au-i on' : 'code-job au-i',
          type: 'button',
          'aria-current': on ? 'true' : null,
          onclick: () => autoOpen(i.id),
        },
        h(
          'span',
          { class: 'job-t' },
          jobDot(dot),
          h('b', null, i.title),
          h('small', null, i.enabled ? autoWhen(i) : '꺼 둠'),
        ),
        line && h('span', { class: 'job-n' }, h('em', null, line)),
      );
    }),
    teachNav(),
  );
}

const heldTitle = (item) =>
  item.kind === 'unlock' ? '화면이 잠겨 있어 기다려요' : '보내기 직전까지 해 두었어요';

function heldLine(item) {
  if (item.state === 'pressing') return '화면이 그대로인지 확인하고 누르는 중이에요';
  if (item.state === 'again')
    return item.kind === 'unlock'
      ? '이어서 하는 중이에요'
      : '다시 채우는 중이에요. 보내기 전에 물어봐요';
  if (item.error) return null;
  if (item.kind === 'unlock') return '잠금을 풀면 저절로 이어서 해요';
  return item.direct
    ? '자리에 없어서 누르지 않았어요. 누르기 전에 화면이 그대로인지 다시 확인해요.'
    : '자리에 없어서 누르지 않았어요. 이어서 하면 같은 내용으로 다시 채우고 물어봐요.';
}

/** 멈춰 둔 일 한 장. name이 있으면 어느 작업의 것인지 */
function heldCard(item, name = null, photo = false) {
  const tell = (what) => () => {
    answered();
    send({ type: 'held', do: what, id: item.id });
  };
  const busy = item.state === 'pressing' || item.state === 'again';
  const line = heldLine(item);
  const go = item.kind === 'send' && item.direct ? '보내기' : '이어서 하기';
  return h(
    'div',
    { class: 'au-c', role: 'group', 'aria-label': heldTitle(item) },
    h('b', null, heldTitle(item)),
    name && h('div', { class: 'au-n' }, name),
    h('div', null, item.title),
    item.fields.length > 0 &&
      h(
        'dl',
        null,
        item.fields.map((f) => [h('dt', null, f.label), h('dd', null, f.value)]),
      ),
    photo && image(item.photo, '멈춘 화면'),
    line && h('div', { class: 'au-n', role: 'status' }, line),
    item.error && h('div', { class: 'note bad', role: 'alert' }, item.error),
    !busy &&
      h(
        'div',
        { class: 'au-b' },
        item.state === 'held' &&
          steady(
            `held:${item.id}`,
            h('button', { class: 'btn accent small', type: 'button', onclick: tell('send') }, go),
          ),
        item.direct && setupButton('화면 열기', tell('open')),
        setupButton(item.state === 'pressed' ? '확인했어요' : '이번은 넘기기', tell('skip')),
      ),
  );
}

/** 그 대화나 알림에 보이는 멈춰 둔 일들 */
// biome-ignore lint/correctness/noUnusedVariables: frame.js · talk.js가 부른다
const heldCards = (chatId = null) =>
  heldItems()
    .filter((i) => chatId === null || i.chatId === chatId)
    .map((i) => {
      const name = jobAll().find((j) => j.chatId === i.chatId)?.title;
      return heldCard(i, chatId === null ? (autoOf(i.chatId)?.title ?? name) : null, true);
    });

/** 컴퓨터를 켤 때 Moida도 켜기. 켤 수 없는 앱에는 보이지 않는다 */
function startupCard() {
  const s = state.startup;
  if (!s?.can) return null;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, '컴퓨터를 켤 때 Moida도 켜기'),
        h('div', null, '창은 뜨지 않아요. 꺼져 있으면 자동화를 하지 못해요'),
        s.error && h('div', { class: 'bad', role: 'alert' }, s.error),
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': s.on ? 'true' : 'false',
        'aria-label': '컴퓨터를 켤 때 Moida도 켜기',
        onclick: () => send({ type: 'startup', on: !s.on }),
      }),
    ),
  );
}

function autoRun(run) {
  const said = run.outcome === 'done' && run.note;
  return h(
    'div',
    { class: 'au-r' },
    jobDot(AUTO_MARK[run.outcome] ?? ''),
    h('time', null, autoDay(run.slot)),
    h(
      'div',
      null,
      said || AUTO_END[run.outcome] || run.outcome,
      !said && run.note && h('small', null, run.note),
    ),
  );
}

/** 말로 바꾸기: 그것을 만든 대화에 보낸다 */
function autoSay(chatId, what) {
  const text = autoInput.value.trim();
  if (!text || text.length > 4000) return;
  autoInput.value = '';
  if (chatId) tabOpen(chatId);
  else tabFresh();
  state.follow = true;
  send({
    type: 'job',
    do: 'send',
    text: `${what}: ${text}`,
    kind: 'desktop',
    ...tuneWish(),
  });
}

/** what은 무엇에 대한 말인지, label은 칸의 이름 */
function autoBox(chatId, what, label, holder) {
  autoSends = () => autoSay(chatId, what);
  autoInput ??= h('textarea', {
    class: 'box-in',
    rows: 1,
    oninput: () => render(),
    onkeydown: (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      autoSends();
    },
  });
  autoInput.placeholder = holder;
  autoInput.setAttribute('aria-label', label);
  return h(
    'div',
    { class: 'box' },
    autoInput,
    h(
      'div',
      { class: 'box-ft' },
      h('div', { class: 'chips' }),
      h(
        'div',
        { class: 'acts' },
        h(
          'button',
          {
            class: 'btn accent go',
            type: 'button',
            'aria-label': '보내기',
            disabled: autoInput.value.trim() === '',
            onclick: () => autoSends(),
          },
          icon('up', 16, 2.2),
        ),
      ),
    ),
  );
}

function autoNone() {
  return [
    h('h2', null, '정해 둔 때에 저절로 해요'),
    h('p', null, '이 컴퓨터의 앱과 로그인된 사이트로 해요. 언제 무엇을 할지 말하면 만들어요.'),
    h(
      'div',
      { class: 'try' },
      AUTO_TRY.map((text) => h('button', { type: 'button', onclick: () => autoMake(text) }, text)),
    ),
  ];
}

function autoPage(i) {
  const held = heldOf(i.chatId);
  const busy = Boolean(state.autos.busy);
  const press = (label, go, off = busy) => {
    const b = setupButton(label, go);
    b.disabled = off;
    return b;
  };
  const rows = [
    ['언제', i.enabled ? autoWhen(i, true) : `꺼 둠 · ${autoWhen(i, true)}`],
    ['어디서', state.status?.name ?? '이 컴퓨터'],
    [
      '꺼져 있으면',
      `켜지면 한 번만 해요. ${autoGrace(i.graceMinutes)}이 지나거나 다음 차례가 오면 건너뛰어요`,
    ],
    ['자리에 없으면', '보내기 직전까지만 해 둬요'],
  ];
  return [
    h('h2', null, i.title),
    h('p', null, i.instruction),
    h(
      'div',
      { class: 'au-b' },
      press('지금 한 번', () => autoTell('run', i), busy || i.doing !== null),
      press(i.enabled ? '끄기' : '켜기', () => autoTell(i.enabled ? 'off' : 'on', i)),
      i.chatId && setupButton('대화 보기', () => tabOpen(i.chatId)),
    ),
    held && heldCard(held, null, paneNarrow()),
    h(
      'dl',
      { class: 'au-kv' },
      rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]),
    ),
    i.runs.length > 0 && h('div', null, h('h3', null, '지난 실행'), i.runs.map(autoRun)),
  ];
}

/** 멈춘 화면: 넓은 창에서는 옆 칸에 */
function autoPane(held) {
  const shot = held && image(held.photo, '멈춘 화면');
  if (!shot || paneNarrow()) return null;
  const pressed = held.state === 'pressed';
  return h(
    'section',
    { class: 'pane au-p', 'aria-label': '멈춘 화면' },
    h(
      'div',
      { class: 'pane-h' },
      h('span', null, `${autoDay(held.at)}에 멈춘 화면`),
      h('span', null, pressed ? '' : '보내기 단추는 누르지 않았어요'),
    ),
    h('div', { class: 'pane-b screen', 'data-keep': 'held' }, shot),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function autosView() {
  if (teachOn || !state.autos?.can) return teachView();
  const i = autoPicked();
  const { error } = state.autos ?? {};
  return [
    h(
      'section',
      { class: 'c talk-c', 'aria-label': '자동화' },
      h('div', { class: 'tabs-bar' }, h('h1', null, '자동화')),
      h(
        'div',
        { class: 'body au', 'data-keep': 'auto' },
        error && h('div', { class: 'note bad', role: 'alert' }, error),
        i ? autoPage(i) : autoNone(),
        !state.startup?.on && startupCard(),
      ),
      i &&
        autoBox(
          i.chatId,
          `자동화 "${i.title}"`,
          '말로 바꾸기',
          '말로 바꾸기: "금요일 말고 목요일로"',
        ),
    ),
    i && autoPane(heldOf(i.chatId)),
  ];
}

/** 끝난 화면 일을 자동화로 바꾸기 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function autoOffer(t) {
  if (!state.autos?.can || t.state !== 'done' || state.kind !== 'desktop') return null;
  if (!jobAsks() || autoOf(t.chatId)) return null;
  return h(
    'button',
    {
      class: 'link',
      type: 'button',
      onclick: () => {
        talkField().value = '방금 한 일을 자동화로 만들어 줘. 언제: ';
        render();
        talkInput.focus();
      },
    },
    icon('clock', 14),
    '자동화로 만들기',
  );
}
