// 연 작업의 커밋 · 올리기 · PR (docs/허브.md 5d-4장). 브랜치 칸이 그린다. app.js · side.js보다 먼저 읽힌다.
// 앱 → core job{do: 'shipLook', chatId} · job{do: 'ship', chatId, act, files, title, body, follow} · job{do: 'shipFollow', chatId, on},
// core → 앱 jobShip{chatId, at, files, why, draft, plan, busy, steps, error, open, pull}.
// 하는 것은 core다: 여기서는 고른 파일과 적은 글만 보낸다. 적던 글은 작업마다 두고 다시 그려도 지운 적이 없다
const SHIPS = new Map();
const SHIP_MAIN = ['main', 'master'];
const SHIP_STEPS = {
  commit: { run: '커밋하는 중', ok: '커밋', fail: '커밋하지 못했어요' },
  push: { run: '올리는 중', ok: '올리기', fail: '올리지 못했어요' },
  pr: { run: 'PR 여는 중', ok: 'PR', fail: 'PR을 열지 못했어요', hand: 'PR' },
};
const SHIP_MARK = { run: 'run', ok: 'ok', fail: 'bad', hand: '' };
const SHIP_PLAN = {
  commit: '일이 끝나면 커밋해요',
  push: '일이 끝나면 커밋하고 올려요',
  pr: '일이 끝나면 PR까지 열어요',
};
const SHIP_CI = {
  success: ['ok', 'CI 통과'],
  pending: ['run', 'CI 도는 중'],
  failure: ['bad', 'CI 실패'],
};
const SHIP_FIX = {
  asked: '하던 일이 끝나면 고쳐요',
  fixing: 'Moda가 고치는 중',
  pushing: '고친 커밋을 올리는 중',
  held: '변경을 보고 올려 주세요',
};

function shipBook(chatId = state.on.chatId) {
  if (!SHIPS.has(chatId))
    SHIPS.set(chatId, {
      view: null,
      round: -1,
      drafted: 0,
      out: new Set(),
      follow: false,
      wrote: { title: false, body: false },
      pressed: false,
    });
  return SHIPS.get(chatId);
}

/** 적는 칸 하나. 다시 그려도 같은 요소라 커서가 남는다 */
function shipField(book, key) {
  book[key] ??= h(key === 'title' ? 'input' : 'textarea', {
    class: 'ship-in',
    id: `ship-${key}`,
    maxlength: key === 'title' ? 200 : 20_000,
    ...(key === 'title' ? { type: 'text' } : { rows: 4 }),
    oninput: () => {
      book.wrote[key] = true;
      if (key === 'title') render();
    },
  });
  return book[key];
}
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
const shipTyping = (el) => [...SHIPS.values()].some((b) => el === b.title);

// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function shipTake(msg) {
  const book = shipBook(msg.chatId);
  const was = book.view;
  book.view = msg;
  const { draft, busy, open } = msg;
  if (draft && draft.n !== book.drafted) {
    // Moda가 채운 것: 사람이 이미 적은 칸은 두고, 뺄 파일은 더한다
    book.drafted = draft.n;
    book.follow = draft.follow;
    for (const f of msg.files)
      if (draft.except.some((e) => shipIn(e, f.path))) book.out.add(f.path);
  }
  if (!was?.busy || busy) return;
  // 끝났다: 다 했으면 적은 글을 비우고, 사람이 눌렀는데 GitHub에서 마저 열어야 하면 바로 연다
  if (!msg.error) book.wrote = { title: false, body: false };
  if (book.pressed && open) openUrl(open);
  book.pressed = false;
  codeAgain();
}

function shipIn(name, path) {
  const at = name.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  return path === at || path.startsWith(`${at}/`);
}

/** 브랜치 칸이 보이는 동안 바뀐 줄과 같은 때에 다시 묻는다 */
function shipSee() {
  const { chatId } = state.on;
  const book = shipBook();
  const { round } = codeBook();
  if (book.round !== round && jobItem()?.place) {
    book.round = round;
    send({ type: 'job', do: 'shipLook', chatId });
  }
  return book;
}

const shipPull = (view) =>
  view?.pull && ['open', 'merging'].includes(view.pull.status) ? view.pull : null;
const shipWorking = () => ['working', 'approval'].includes(jobItem()?.state);

/** 바뀐 파일에, 커밋한 것을 되돌려 놓아 거기에는 없는 파일까지 */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function shipFiles(files) {
  const seen = new Set(files.map((f) => f.path));
  const more = (shipBook().view?.files ?? []).filter((f) => !seen.has(f.path));
  return [...files, ...more];
}

/** 아직 커밋하지 않은 파일의 고르기. 커밋한 파일이면 없다 */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function shipCheck({ path }) {
  const book = shipBook();
  const file = book.view?.files.find((f) => f.path === path);
  if (!file || rivalOpen()) return null;
  const on = !file.secret && !book.out.has(path);
  return h('input', {
    type: 'checkbox',
    checked: on,
    disabled: file.secret || book.view.busy,
    'aria-label': `${path} 커밋하기`,
    onchange: () => {
      if (on) book.out.add(path);
      else book.out.delete(path);
      render();
    },
  });
}

const shipRow = (mark, label, note = null, off = false) =>
  h(
    'div',
    { class: off ? 'ship-st off' : 'ship-st' },
    h('i', { class: `ship-mark ${mark}`, 'aria-hidden': 'true' }),
    h('span', null, label),
    note && h('small', { title: note }, note),
  );

function shipSteps({ steps }) {
  return h(
    'div',
    { class: 'ship-pr', role: 'status' },
    steps.map((s) => shipRow(SHIP_MARK[s.state], SHIP_STEPS[s.act][s.state], s.note)),
  );
}

function shipSwitch(on, onclick) {
  return h(
    'div',
    { class: 'ship-sw' },
    h('button', {
      class: 'tg',
      type: 'button',
      role: 'switch',
      'aria-checked': on ? 'true' : 'false',
      'aria-label': 'CI가 실패하면 Moda가 이어서 고치기',
      onclick,
    }),
    h('span', null, 'CI가 실패하면 Moda가 이어서 고치기'),
  );
}

/** 머지했거나 닫힌 PR. 새로 고친 것이 있으면 아래에서 새 PR을 연다 */
const shipDone = (pull) => [
  h(
    'div',
    { class: 'ship-pr' },
    h('b', null, `#${pull.number} ${pull.title}`),
    h('span', null, pull.status === 'merged' ? '머지했어요' : 'GitHub에서 닫혔어요'),
  ),
  h(
    'div',
    { class: 'ship-row' },
    h(
      'button',
      { class: 'btn soft', type: 'button', onclick: () => openUrl(pull.url) },
      'GitHub에서 보기',
    ),
  ),
];

/** 연 PR: CI와 머지까지. 머지는 관리자가 웹에서 */
function shipPr(pull, chatId) {
  const { follow, ci } = pull;
  const [mark, label] = SHIP_CI[ci] ?? ['', 'CI 결과를 기다려요'];
  const failed = follow.failed.length;
  const fix = follow.on && SHIP_FIX[follow.status];
  return [
    h(
      'div',
      { class: 'ship-pr' },
      h('b', null, `#${pull.number} ${pull.title}`),
      pull.base && h('span', null, `${pull.base}으로`),
    ),
    h(
      'div',
      null,
      shipRow(mark, label, ci === 'failure' && failed > 0 ? follow.failed.join(' · ') : null, !ci),
      fix &&
        shipRow(
          follow.status === 'held' ? '' : 'run',
          fix,
          follow.status === 'fixing' ? `${follow.attempt}번째` : null,
        ),
      shipRow('', '머지', pull.planned ? '예약했어요' : '관리자가 웹에서', true),
    ),
    shipSwitch(follow.on, () => send({ type: 'job', do: 'shipFollow', chatId, on: !follow.on })),
    h(
      'div',
      { class: 'ship-row even' },
      h(
        'button',
        { class: 'btn soft', type: 'button', onclick: () => openUrl(pull.url) },
        'GitHub에서 보기',
      ),
      state.status?.web &&
        h(
          'button',
          { class: 'btn soft', type: 'button', onclick: () => openWeb(chatId) },
          pull.planned ? '웹에서 보기' : '웹에서 머지 예약',
        ),
    ),
  ];
}

/** 어디까지 할 수 있는 폴더인가 */
function shipReach({ at }) {
  if (!at?.repo) return 'commit';
  if (at.branch === at.base || SHIP_MAIN.includes(at.branch)) return 'commit';
  return at.repo.host.toLowerCase() === 'github.com' ? 'pr' : 'push';
}

function shipLabel(count, act, pull, ahead) {
  const some = count > 0 ? `파일 ${count}개 커밋` : '';
  if (act === 'commit') return some || '커밋';
  const to = act === 'pr' && !pull ? 'PR 열기' : '올리기';
  if (some) return `${some}하고 ${to}`;
  return ahead > 0 && to === 'PR 열기' ? '올리고 PR 열기' : to;
}

function shipForm(book, chatId) {
  const { view } = book;
  const pull = shipPull(view);
  const files = view.files.filter((f) => !f.secret && !book.out.has(f.path)).map((f) => f.path);
  const act = shipReach(view);
  const ahead = view.at?.ahead ?? 0;
  const ready =
    files.length > 0 ||
    (act !== 'commit' && (ahead > 0 || (!view.pull && act === 'pr' && view.at?.pushed)));
  // GitHub에서 마저 열게 한 뒤에는 새로 고친 것이 있을 때만 다시 보인다
  if (view.open && !view.error && files.length === 0) return null;
  if (!ready && view.files.length === 0) return null;
  const title = shipField(book, 'title');
  const body = shipField(book, 'body');
  if (!book.wrote.title) title.value = view.draft?.title || (pull ? '' : (jobItem()?.title ?? ''));
  if (!book.wrote.body)
    body.value =
      view.draft?.body || (state.job?.lines.findLast((l) => l.kind === 'final')?.text ?? '');
  title.placeholder = pull ? '무엇을 더 고쳤는지 한 줄' : '';
  const long = act === 'pr' && !pull;
  const working = shipWorking();
  // 커밋할 파일이 없으면(이미 커밋했으면) 올리기만 하므로 제목이 필요 없다
  const named = title.value.trim() !== '' || (files.length === 0 && !long);
  const go = (to) => () => {
    book.pressed = true;
    send({
      type: 'job',
      do: 'ship',
      chatId,
      act: to,
      files,
      title: title.value.trim() || '올리기',
      body: long ? body.value.trim() : '',
      ...(long ? { follow: book.follow } : {}),
    });
  };
  const button = (to, main) =>
    h(
      'button',
      {
        class: main ? 'btn accent' : 'btn soft',
        type: 'button',
        disabled: working || view.busy || rivalOpen() || !ready || !named,
        title: working ? 'Moda의 일이 끝난 뒤에 할 수 있어요' : null,
        onclick: go(to),
      },
      main ? shipLabel(files.length, to, pull, ahead) : '커밋만',
    );
  return [
    (files.length > 0 || long) && [
      h('label', { for: 'ship-title' }, long ? '제목' : '커밋 메시지'),
      title,
    ],
    long && [
      h('label', { for: 'ship-body' }, '설명'),
      body,
      shipSwitch(book.follow, () => {
        book.follow = !book.follow;
        render();
      }),
    ],
    h(
      'div',
      { class: 'ship-row' },
      button(act, true),
      act !== 'commit' && files.length > 0 && button('commit', false),
    ),
    act === 'commit' && view.at?.repo && sideNote('기본 브랜치라 커밋까지만 해요'),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function shipCard() {
  const { chatId } = state.on;
  const book = shipSee();
  const { view } = book;
  if (rivalOpen()) return sideNote('후보를 고르면 여기서 커밋하고 PR을 열어요');
  if (!view?.at) return view?.why ? sideNote(view.why, true) : null;
  const pull = shipPull(view);
  const { steps, busy, error, open, plan } = view;
  const stuck = steps.length > 0 && (busy || error !== null || steps.at(-1).state === 'hand');
  return h(
    'div',
    { class: 'ship' },
    plan && h('div', { class: 'ship-pr' }, shipRow('run', SHIP_PLAN[plan])),
    stuck && shipSteps(view),
    error && sideNote(error, true),
    open &&
      !busy &&
      h(
        'div',
        { class: 'ship-row' },
        h(
          'button',
          { class: 'btn accent', type: 'button', onclick: () => openUrl(open) },
          'GitHub에서 PR 쓰기',
          icon('out', 13),
        ),
      ),
    view.pull && !busy && (pull ? shipPr(pull, chatId) : shipDone(view.pull)),
    !busy && !plan && shipForm(book, chatId),
  );
}
