// 같은 일을 후보 여럿에게 맡기고 하나를 고른다 (docs/허브.md 5t장). app.js보다 먼저 읽힌다.
// 앱 → core job{do: 'engines'} · job{do: 'rivals', chatId} · job{do: 'pick', chatId, turn, version, taskId 또는 none},
// core → 앱 engines{items[{engine, label, models, left}], why} · rivals{chatId, turn{turn, version, open, decided, picked, items}, busy, error}
const RIVALS = 'rivals';
const RIVALS_MAX = 3;
const RIVAL = {
  /** 새 작업을 맡길 후보들. 하나에게만 맡기면 null */
  rows: null,
  /** core의 engines */
  engines: null,
  /** 견주기를 물은 작업과 그때의 상태 */
  asked: null,
  /** 한 번 더 확인하는 후보의 일. 모두 쓰지 않기면 'none' */
  sure: null,
  /** 막 로그인한 AI가 목록에 오를 때까지 다시 묻는 시계 */
  wait: null,
  /** 사진이 큰 비교 칸을 화면을 그릴 때마다 다시 만들지 않게 */
  made: null,
};

const RIVAL_TURN = ['queued', 'running', 'waiting'];
const rivalRuns = (items) => items.filter((i) => RIVAL_TURN.includes(i.status)).length;

// ── 새 작업: 후보 고르기 ──

/** 고를 수 있는 AI를 다시 묻는다. 로그인이 바뀌었을 때도 */
function rivalFresh() {
  if (RIVAL.rows) send({ type: 'job', do: 'engines' });
}

function rivalToggle() {
  RIVAL.rows = RIVAL.rows ? null : [];
  rivalFresh();
  render();
}

/** 이 엔진에서 고를 수 있는 모델. 목록이 없는 엔진은 기본과 빠른 것만 */
const rivalModels = (e) => [
  { value: '', label: '기본 모델' },
  ...(e?.models?.filter((m) => m.value !== '') ?? [{ value: 'fast', label: '빠른 모델' }]),
];

/** 아직 고르지 않은 짝. 다른 엔진부터 */
function rivalNext(rows) {
  const items = RIVAL.engines?.items ?? [];
  const pairs = [0, 1, 2, 3].flatMap((n) =>
    items.flatMap((e) => {
      const model = rivalModels(e)[n];
      return model ? [{ engine: e.engine, model: model.value }] : [];
    }),
  );
  return pairs.find((p) => !rows.some((r) => r.engine === p.engine && r.model === p.model));
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function rivalEngines(msg) {
  RIVAL.engines = msg;
  if (!RIVAL.rows || !msg.items) return;
  clearTimeout(RIVAL.wait);
  if (state.claude && codexOn(state.claude) && !msg.items.some((e) => e.engine === 'codex'))
    RIVAL.wait = setTimeout(rivalFresh, 5_000);
  // 고른 뒤 로그아웃한 엔진은 뺀다
  RIVAL.rows = RIVAL.rows.filter((r) => msg.items.some((e) => e.engine === r.engine));
  while (RIVAL.rows.length < 2) {
    const next = rivalNext(RIVAL.rows);
    if (!next) break;
    RIVAL.rows.push(next);
  }
}

/** 후보에게 맡길 수 없는 까닭. 없으면 null */
function rivalProblem() {
  const can = PLACE.can.get(PLACE.folder);
  if (can === false) return '저장소가 아닌 폴더예요. 후보는 저장소의 사본에서만 일해요';
  if (can !== true) return can === null ? '볼 수 없는 폴더예요' : '폴더를 확인하는 중…';
  const { why, items } = RIVAL.engines ?? {};
  if (why) return why;
  if (!items) return '맡길 수 있는 AI를 확인하는 중…';
  if (items.length === 0) return '이 컴퓨터에서 쓸 수 있는 AI가 없어요. AI에 먼저 로그인해 주세요';
  const pairs = new Set(RIVAL.rows.map((r) => `${r.engine}:${r.model}`));
  return pairs.size < RIVAL.rows.length ? 'AI와 모델이 같은 후보가 있어요' : null;
}

// biome-ignore lint/correctness/noUnusedVariables: place.js가 부른다
const rivalReady = () => !RIVAL.rows || rivalProblem() === null;
// biome-ignore lint/correctness/noUnusedVariables: place.js가 부른다
const rivalWish = () => (RIVAL.rows ? { copy: true, rivals: RIVAL.rows } : null);
/** 새 작업이 시작됐다: 다음 작업은 다시 하나에게 */
// biome-ignore lint/correctness/noUnusedVariables: tabs.js가 부른다
const rivalReset = () => {
  RIVAL.rows = null;
};

// biome-ignore lint/correctness/noUnusedVariables: place.js가 부른다
const rivalChip = () =>
  h(
    'button',
    {
      class: 'pick-chip',
      type: 'button',
      'aria-pressed': RIVAL.rows ? 'true' : 'false',
      title: '같은 일을 둘이나 셋에게 맡기고 하나를 골라요',
      onclick: rivalToggle,
    },
    RIVAL.rows?.length ? `후보 ${RIVAL.rows.length}개` : '후보',
  );

const RIVAL_WINDOWS = { five_hour: '5시간', seven_day: '7일' };
/** 가장 적게 남은 구독 한도 */
function rivalLeft(e) {
  const known = (e?.left ?? []).filter((w) => w.percent !== null);
  if (known.length === 0) return '남은 한도 모름';
  const w = known.reduce((a, b) => (b.percent > a.percent ? b : a));
  const left = Math.max(0, Math.round(100 - w.percent));
  return `${RIVAL_WINDOWS[w.window] ?? w.window} 한도 ${left}% 남음`;
}

function rivalRow(row, at) {
  const items = RIVAL.engines.items;
  const engine = items.find((e) => e.engine === row.engine);
  const select = (label, options, value, pick) =>
    h(
      'select',
      {
        class: 'pick-chip',
        'aria-label': `후보 ${at + 1}의 ${label}`,
        onchange: (e) => {
          RIVAL.rows[at] = pick(e.target.value);
          render();
        },
      },
      options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)),
    );
  return h(
    'div',
    { class: 'rv-row' },
    select(
      'AI',
      items.map((e) => ({ value: e.engine, label: e.label })),
      row.engine,
      (name) => ({ engine: name, model: '' }),
    ),
    select('모델', rivalModels(engine), row.model, (model) => ({ ...row, model })),
    h('span', { class: 'rv-left' }, rivalLeft(engine)),
    RIVAL.rows.length > 2 &&
      iconButton('x', `후보 ${at + 1} 빼기`, () => {
        RIVAL.rows.splice(at, 1);
        render();
      }),
  );
}

/** 입력 칸 위의 후보 칸 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function rivalPick() {
  if (!RIVAL.rows || state.on.chatId || state.kind !== 'code' || !placeFolder()) return null;
  const problem = rivalProblem();
  const items = RIVAL.engines?.items ?? [];
  const next = items.length > 0 && RIVAL.rows.length < RIVALS_MAX && rivalNext(RIVAL.rows);
  const codex = state.claude && !codexOn(state.claude) && !items.some((e) => e.engine === 'codex');
  return h(
    'section',
    { class: 'rv-pick', 'aria-label': '같은 일을 맡길 후보' },
    h('p', null, '같은 말을 각자의 사본에서 따로 해요. 구독은 후보마다 써요'),
    problem && h('p', { class: 'rv-why', role: 'status' }, problem),
    items.length > 0 && RIVAL.rows.map(rivalRow),
    items.length > 0 &&
      (next || codex) &&
      h(
        'div',
        { class: 'rv-more' },
        next &&
          h(
            'button',
            {
              class: 'text',
              type: 'button',
              onclick: () => {
                RIVAL.rows.push(next);
                render();
              },
            },
            '후보 더하기',
          ),
        codex &&
          h(
            'button',
            {
              class: 'text',
              type: 'button',
              onclick: () => {
                codexStep('login')();
                settingsOpen('연결');
              },
            },
            'Codex 로그인하기',
          ),
      ),
  );
}

// ── 맡긴 작업: 견주기 ──

/** 연 작업의 후보들. 후보를 맡긴 작업이 아니거나 아직 받지 못했으면 null */
function rivalTurn() {
  const item = jobItem();
  const { chatId } = state.on;
  const key = item?.rivals ? `${chatId}:${item.state}` : null;
  if (RIVAL.asked !== key) {
    RIVAL.asked = key;
    send({ type: 'job', do: 'rivals', ...(key ? { chatId } : {}) });
  }
  return key && state.rivals?.chatId === chatId ? state.rivals.turn : null;
}

/** core가 보낸 후보들. 끝난 후보가 있으면 바뀐 줄을 다시 읽는다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function rivalTake(msg) {
  const stages = (v) => v?.turn?.items.map((i) => `${i.status}:${i.merge}`).join();
  const moved = state.rivals?.chatId === msg.chatId && stages(state.rivals) !== stages(msg);
  state.rivals = msg;
  if (moved && msg.chatId === state.on.chatId) codeAgain();
}

/** 비교 탭이 있는가 */
// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
const rivalCan = () => Boolean(jobItem()?.rivals);
/** 아직 고르지 않았는가 */
const rivalOpen = () => {
  const turn = rivalTurn();
  return turn !== null && turn.open && !turn.decided;
};

/** 바뀐 줄 · 화면 탭이 보일 후보. 고른 뒤에는 고른 것, 없으면 null */
function rivalAt() {
  const turn = rivalTurn();
  if (!turn) return null;
  if (turn.decided) return turn.items.find((i) => i.task_id && i.task_id === turn.picked) ?? null;
  return turn.items.find((i) => i.task_id === state.on.rival) ?? turn.items.find((i) => i.copy);
}

/** 바뀐 줄을 읽을 후보의 사본. 고른 뒤에는 작업의 사본에 합쳐져 있다 */
// biome-ignore lint/correctness/noUnusedVariables: code.js가 부른다
const rivalCopy = () => (rivalOpen() ? (rivalAt()?.copy ?? null) : null);

/** 옆 칸 머리에서 후보를 바꿔 본다 */
// biome-ignore lint/correctness/noUnusedVariables: code.js · shots.js가 부른다
function rivalSelect() {
  if (!rivalOpen()) return null;
  const at = rivalAt();
  return h(
    'select',
    {
      class: 'shot-p',
      'aria-label': '볼 후보',
      onchange: (e) => {
        state.on.rival = e.target.value;
        render();
      },
    },
    rivalTurn()
      .items.filter((i) => i.task_id)
      .map((i) => h('option', { value: i.task_id, selected: i === at }, i.name)),
  );
}

function rivalSee(item, what) {
  state.on.rival = item.task_id;
  paneShow(what);
}

const RIVAL_MERGE = {
  waiting: '합치는 중',
  checking: '합치는 중',
  merged: '합침',
  closing: '고르지 않음',
  passed: '고르지 않음',
  none: '바뀐 것 없음',
  conflict: '충돌',
  left: '합치지 못함',
  failed: '합치지 못함',
};
const RIVAL_STATE = {
  queued: '차례를 기다려요',
  waiting: '기다리는 중',
  running: '일하는 중',
  done: '끝남',
  failed: '끝내지 못함',
  cancelled: '멈춤',
};
const rivalState = (i) =>
  RIVAL_MERGE[i.merge] ?? (i.task_id ? (RIVAL_STATE[i.status] ?? i.status) : '사본 만드는 중');

function rivalTook(seconds) {
  if (seconds < 60) return `${seconds}초`;
  const min = Math.round(seconds / 60);
  return min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간 ${min % 60}분`;
}
const rivalTokens = (n) =>
  n < 10_000 ? n.toLocaleString('ko-KR') : `${Math.round(n / 10_000).toLocaleString('ko-KR')}만`;

const RIVAL_CHECK = {
  waiting: ['', '차례 기다림'],
  preparing: ['', '준비하는 중'],
  testing: ['', '테스트하는 중'],
  passed: ['good', '통과'],
  failed: ['bad', '실패'],
  broken: ['bad', '돌리지 못함'],
  stopped: ['', '멈춤'],
};
/** 앱이 돌린 테스트. 없으면 후보가 적은 것을 그렇다고 밝혀서 */
function rivalTests({ check, tests }) {
  if (!check) return tests ? ['', `${tests} · AI가 적음`] : ['', '돌리지 않음'];
  const [kind, name] = RIVAL_CHECK[check.state] ?? ['', check.state];
  const more = [
    check.state === 'failed' && check.baseline === 'failed' && '시작할 때도 실패',
    check.test_files > 0 && `테스트 파일 ${check.test_files}개 고침`,
    check.stale && '테스트한 뒤 코드가 바뀜',
    check.state === 'broken' && check.error,
  ].filter(Boolean);
  return [kind, [name, ...more].join(' · ')];
}

function rivalScreen({ screen }) {
  if (!screen) return null;
  const bad = [...new Set(screen.sizes.flatMap(shotBad))];
  return bad.length > 0 ? ['bad', bad.join(' · ')] : ['good', '문제 없음'];
}

function rivalCard(i, turn) {
  const row = (name, value, kind = '') =>
    h('div', null, h('dt', null, name), h('dd', { class: kind }, value));
  const done = i.status === 'done';
  const [testKind, tests] = rivalTests(i);
  const screen = rivalScreen(i);
  const choosing = turn.open && !turn.decided;
  const picked = turn.decided && i.task_id !== null && i.task_id === turn.picked;
  return h(
    'article',
    { class: picked ? 'rv-card on' : 'rv-card' },
    h('h4', null, h('b', null, i.name), h('span', null, rivalState(i))),
    i.error && h('p', { class: 'bad' }, i.error),
    i.text && h('div', { class: 'rv-said' }, answerText(i.text)),
    h(
      'dl',
      null,
      done && row('테스트', tests, testKind),
      screen && row('화면', screen[1], screen[0]),
      i.change && row('바뀐 줄', [`파일 ${i.change.files}개`, codeCount(i.change)]),
      i.seconds !== null && row('걸린 시간', rivalTook(i.seconds)),
      i.tokens > 0 && row('쓴 토큰', rivalTokens(i.tokens)),
    ),
    i.screen &&
      h(
        'button',
        {
          class: 'rv-shot',
          type: 'button',
          title: '고치기 전과 비교',
          onclick: () => rivalSee(i, SHOTS),
        },
        h('img', {
          src: `data:image/jpeg;base64,${i.screen.image}`,
          alt: `${i.name}가 고친 뒤의 ${i.screen.path}`,
        }),
      ),
    choosing &&
      done &&
      h(
        'div',
        { class: 'rv-do' },
        h(
          'button',
          {
            class: 'btn accent small',
            type: 'button',
            disabled: state.rivals.busy,
            onclick: () => rivalAsk(i, turn),
          },
          '이걸로 고르기',
        ),
        i.copy &&
          h(
            'button',
            { class: 'btn soft small', type: 'button', onclick: () => rivalSee(i, 'diff') },
            '바뀐 줄',
          ),
      ),
  );
}

/** 고르면 도는 후보가 멈추므로 그때만 한 번 더 묻는다 */
function rivalAsk(item, turn) {
  if (rivalRuns(turn.items) === 0) return rivalGo(item.task_id, turn);
  RIVAL.sure = item.task_id;
  render();
}

function rivalGo(taskId, { turn, version }) {
  RIVAL.sure = null;
  const chosen = taskId === 'none' ? { none: true } : { taskId };
  send({ type: 'job', do: 'pick', chatId: state.on.chatId, turn, version, ...chosen });
  render();
}

function rivalSure(turn) {
  const item = turn.items.find((i) => i.task_id === RIVAL.sure);
  const button = (label, kind, onclick) =>
    h('button', { class: `btn ${kind} small`, type: 'button', onclick }, label);
  return h(
    'div',
    { class: 'rv-sure', role: 'alert' },
    h(
      'span',
      null,
      item
        ? `${item.name}로 정할까요? 아직 일하는 후보 ${rivalRuns(turn.items)}개는 멈춰요`
        : '모두 쓰지 않을까요? 한 일은 브랜치에만 남아요',
    ),
    button(item ? '정하기' : '쓰지 않기', 'accent', () => rivalGo(RIVAL.sure, turn)),
    button('취소', 'soft', () => {
      RIVAL.sure = null;
      render();
    }),
  );
}

function rivalHead(turn) {
  const runs = rivalRuns(turn.items);
  const choosing = turn.open && !turn.decided;
  if (choosing && RIVAL.sure) return rivalSure(turn);
  const said = turn.decided
    ? turn.picked
      ? '고른 후보를 작업의 사본에 합쳐요. 나머지는 브랜치로 남아요'
      : '모두 쓰지 않기로 했어요. 한 일은 브랜치에 남아요'
    : !choosing
      ? '맡긴 후보'
      : runs > 0
        ? `후보 ${runs}개가 일하는 중`
        : '하나를 골라 주세요';
  return h(
    'div',
    { class: 'rv-h' },
    h('b', null, said),
    choosing &&
      h(
        'button',
        {
          class: 'btn soft small',
          type: 'button',
          disabled: state.rivals.busy,
          onclick: () => {
            RIVAL.sure = 'none';
            render();
          },
        },
        '모두 쓰지 않기',
      ),
  );
}

/** 옆 칸: 후보를 나란히 */
// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
function rivalsView() {
  const turn = rivalTurn();
  const error = state.rivals?.chatId === state.on.chatId && state.rivals.error;
  if (!turn)
    return h('div', { class: 'pane-b' }, h('div', { class: 'empty pad' }, error || '불러오는 중…'));
  const { made } = RIVAL;
  if (made?.of !== state.rivals)
    RIVAL.made = {
      of: state.rivals,
      el: h(
        'div',
        { class: 'rv-list' },
        turn.items.map((i) => rivalCard(i, turn)),
      ),
    };
  return h(
    'div',
    { class: 'pane-b rv', 'data-keep': `rivals-${state.on.chatId}` },
    rivalHead(turn),
    error && h('p', { class: 'note bad', role: 'alert' }, error),
    RIVAL.made.el,
  );
}

/** 대화에: 후보마다 한 줄과, 고를 때가 되면 답을 기다리는 카드 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function rivalTalk() {
  if (!rivalOpen()) return null;
  const { items } = rivalTurn();
  const done = items.filter((i) => i.status === 'done').length;
  const shown = state.on.pane && !paneNarrow();
  return [
    items.map((i) =>
      h(
        'div',
        { class: RIVAL_TURN.includes(i.status) ? 'did on' : 'did' },
        [i.name, rivalState(i), i.seconds !== null && rivalTook(i.seconds)]
          .filter(Boolean)
          .join(' · '),
      ),
    ),
    done > 0 &&
      h(
        'div',
        { class: 'a question' },
        h('b', { class: 'ask-t' }, '답을 기다려요'),
        h(
          'div',
          null,
          rivalRuns(items) > 0
            ? '먼저 끝난 후보가 있어요. 기다렸다가 비교하거나 지금 고를 수 있어요.'
            : `${done === items.length ? '모두 끝났어요' : `${done}개가 끝났어요`}. ${shown ? '오른쪽 비교에서' : '비교에서'} 하나를 골라 주세요.`,
        ),
        !shown && setupButton('비교 보기', () => paneShow(RIVALS), true),
      ),
  ];
}
