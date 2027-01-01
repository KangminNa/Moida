// 한 번 보여 준 일 (docs/허브.md 8r-2장): 자동화 화면의 둘째 묶음. app.js보다 먼저 읽힌다.
// core의 teach{now, items, shown, error}를 그리고 teach{do: start · done · quit · drop · flip}으로 돌려보낸다. 고치기는 말로도 한다 (pc_learn)

/** 보고 있는 것: 보여 준 일의 id · 새로 보여 주기(new) · 자동화를 보는 중(null) */
let teachOn = null;
/** 버리기를 한 번 눌렀나 */
let teachSure = false;
let teachName = null;

const TEACH_NEW = 'new';
const TEACH_PICK = { same: '늘 같게', each: '할 때마다 정함' };
const TEACH_NOW = {
  wait: 'Moda의 화면 일이 끝나기를 기다려요',
  find: '보여 줄 화면을 기다려요',
  watch: '보고 있어요. 평소처럼 해 보세요',
};

const teachItems = () => state.teach?.items ?? [];
const teachTell = (what, more) => send({ type: 'teach', do: what, ...more });

// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function teachTake(msg) {
  const was = state.teach;
  state.teach = msg;
  // 방금 끝난 것 · 이름을 바꾼 것을 이어서 보인다
  if (msg.shown && msg.shown.id !== was?.shown?.id) teachOn = msg.shown.id;
  const here = teachOn === TEACH_NEW || msg.items.some((i) => i.id === teachOn);
  if (teachOn && !here) teachOn = msg.items[0]?.id ?? null;
}

function teachOpen(id) {
  teachOn = id;
  teachSure = false;
  state.view = 'autos';
  if (look.left) render();
  else lookSet({ left: true });
}

// biome-ignore lint/correctness/noUnusedVariables: auto.js가 부른다
function teachNav() {
  const t = state.teach;
  if (!t) return null;
  const at = teachOn ?? (state.autos?.can ? null : TEACH_NEW);
  const row = (id, dot, name, side, line) =>
    h(
      'button',
      {
        class: at === id ? 'code-job au-i on' : 'code-job au-i',
        type: 'button',
        'aria-current': at === id ? 'true' : null,
        onclick: () => teachOpen(id),
      },
      h('span', { class: 'job-t' }, jobDot(dot), h('b', null, name), h('small', null, side)),
      line && h('span', { class: 'job-n' }, h('em', null, line)),
    );
  return [
    state.autos?.can && h('hr'),
    jobHead('보여 준 일', '한 번 보여 주기', () => teachOpen(TEACH_NEW)),
    t.now && row(TEACH_NEW, 'spin', t.now.name || '보여 주는 중', '', TEACH_NOW[t.now.state]),
    teachItems().map((i) =>
      row(i.id, '', i.name, '', `${i.site}${i.ok > 0 ? ` · ${i.ok}번 해냄` : ''}`),
    ),
  ];
}

/** 새로 보여 주기 */
function teachStart() {
  teachName ??= h('input', {
    type: 'text',
    maxlength: '60',
    placeholder: '할 일의 이름: 반차 임시 보관',
    'aria-label': '보여 줄 일의 이름',
    onkeydown: (e) => {
      if (e.key === 'Enter' && !e.isComposing) go();
    },
  });
  const go = () => {
    teachTell('start', { name: teachName.value.trim() });
    teachName.value = '';
  };
  const b = setupButton(state.page?.on ? '보여 주기' : 'Chrome 직접 연결 켜고 보여 주기', go, true);
  if (!state.page?.on) b.title = PAGE_RISK;
  return [
    h('h2', null, '한 번 보여 주면 다음부터 그대로 해요'),
    h('p', null, 'Chrome에서 평소처럼 한 번만 해 보세요. 누른 차례를 배워 둬요.'),
    state.teach.error && h('div', { class: 'note bad', role: 'alert' }, state.teach.error),
    h('div', { class: 'te-new' }, teachName, b),
    h(
      'dl',
      { class: 'au-kv' },
      [
        ['배우는 것', '누른 단추와 메뉴, 목록에서 고른 것, 쓴 칸의 이름'],
        ['저장하지 않는 것', '쓴 글, 비밀번호, 화면 사진'],
        ['알아 둘 것', '보여 주는 동안 누른 저장과 제출은 실제로 돼요'],
      ].map(([k, v]) => [h('dt', null, k), h('dd', null, v)]),
    ),
  ];
}

/** 보여 주는 중 */
function teachNow(now) {
  return [
    h('h2', null, now.name || '보여 주는 중'),
    h('p', { role: 'status' }, [TEACH_NOW[now.state], now.site].filter(Boolean).join(' · ')),
    now.hint && h('div', { class: 'note' }, now.hint),
    now.lines.length > 0 &&
      h(
        'ol',
        { class: 'te-l' },
        now.lines.map((l) => h('li', null, l)),
      ),
    h(
      'div',
      { class: 'au-b' },
      now.lines.length > 0 && setupButton('다 했어요', () => teachTell('done'), true),
      setupButton('그만두기', () => teachTell('quit')),
    ),
  ];
}

function teachLine(i, l) {
  const tag = TEACH_PICK[l.pick];
  const cls = l.pick === 'each' ? 'te-p each' : 'te-p';
  return h(
    'li',
    { class: l.unread ? 'un' : null },
    h('span', null, h('b', null, l.on), ` ${l.what}`),
    tag &&
      (l.flip
        ? h(
            'button',
            {
              class: cls,
              type: 'button',
              title: `${TEACH_PICK[l.flip]} 쪽으로 바꾸기`,
              'aria-label': `${l.on}: ${tag}. ${TEACH_PICK[l.flip]} 쪽으로 바꾸기`,
              onclick: () => teachTell('flip', { id: i.id, n: l.n, to: l.flip }),
            },
            tag,
          )
        : h('span', { class: cls }, tag)),
  );
}

/** 대화 칸에 적어 주고 사람이 채운다 */
function teachTalk(text) {
  tabFresh();
  talkField().value = text;
  render();
  talkInput.focus();
}

function teachPage(i) {
  const shown = state.teach.shown?.id === i.id ? state.teach.shown : null;
  const each = [...new Set(i.lines.filter((l) => l.pick === 'each').map((l) => l.on))];
  const seconds = Math.max(1, Math.round((shown?.ms ?? 0) / 1000));
  const took = seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
  return [
    shown &&
      h(
        'div',
        { class: 'te-ok', role: 'status' },
        icon('check', 16, 2.2),
        `보여 주기를 마쳤어요 · ${took} · 동작 ${i.lines.length}개`,
      ),
    h('h2', null, i.name),
    h('p', null, `${i.site} · 이 컴퓨터에만 저장해요`),
    shown?.notes.map((n) => h('div', { class: 'note' }, n)),
    h(
      'div',
      null,
      h('h3', null, '이렇게 할게요'),
      h(
        'ol',
        { class: 'te-l' },
        i.lines.map((l) => teachLine(i, l)),
      ),
      i.proof && h('div', { class: 'note' }, `끝나면 나오는 글: "${i.proof}"`),
    ),
    h(
      'div',
      { class: 'au-b' },
      setupButton(
        '한번 해 보기',
        () =>
          teachTalk(
            [`"${i.name}" 해 줘 (${i.site}).`, ...each.map((name) => `${name}: `)].join('\n'),
          ),
        true,
      ),
      state.autos?.can &&
        setupButton('시각 정하기', () =>
          teachTalk(
            [
              `자동화로 만들어 줘: "${i.name}" (${i.site}).`,
              '언제: ',
              ...each.map((n) => `${n}: `),
            ].join('\n'),
          ),
        ),
      setupButton(teachSure ? '정말 버리기' : '버리기', () => {
        if (teachSure) teachTell('drop', { id: i.id });
        teachSure = !teachSure;
        render();
      }),
    ),
    paneNarrow() && image(shown?.photo, '보여 주신 화면'),
  ];
}

/** 보여 준 마지막 화면. 앱을 끄면 사라진다 */
function teachPane(i) {
  const shot = state.teach.shown?.id === i.id && image(state.teach.shown.photo, '보여 주신 화면');
  if (!shot || paneNarrow()) return null;
  return h(
    'section',
    { class: 'pane au-p', 'aria-label': '보여 주신 화면' },
    h(
      'div',
      { class: 'pane-h' },
      h('span', null, '보여 주신 화면'),
      h('span', null, '쓴 글과 이 사진은 저장하지 않아요'),
    ),
    h('div', { class: 'pane-b screen', 'data-keep': 'taught' }, shot),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: auto.js가 부른다
function teachView() {
  const { now } = state.teach;
  const i = teachItems().find((one) => one.id === teachOn);
  const body = i ? teachPage(i) : now ? teachNow(now) : teachStart();
  return [
    h(
      'section',
      { class: 'c talk-c', 'aria-label': '보여 준 일' },
      h('div', { class: 'tabs-bar' }, h('h1', null, '자동화')),
      h('div', { class: 'body au', 'data-keep': 'teach' }, body),
      i &&
        autoBox(
          state.teach.shown?.id === i.id ? state.teach.shown.chatId : null,
          `보여 준 일 "${i.name}" 고치기`,
          '말로 고치기',
          '말로 고치기: "단위는 할 때마다 물어봐"',
        ),
    ),
    i && teachPane(i),
  ];
}
