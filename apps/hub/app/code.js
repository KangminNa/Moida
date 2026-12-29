// 연 작업의 폴더에서 바뀐 줄 · 파일 (docs/허브.md 5d-2장). 읽기만 한다. 줄에 다는 메모는 note-view.js. app.js보다 먼저 읽힌다.
// 앱 → core job{do: 'code', chatId, copy?(후보의 사본), what: changes · lines · tree · find · read, path}, core → 앱 jobCode{chatId, what, path, refused, message, value}.
// 받은 것은 작업마다 책(book)에 두고, 새로 물어도 답이 올 때까지 앞의 것을 보인다. 큰 파일을 화면을 그릴 때마다 만들지 않게 만든 요소도 함께 둔다
const CODE_WHY = {
  not_granted: '파일 쓰기를 허용한 폴더가 아니에요',
  no_folder: '폴더를 찾지 못했어요',
  no_git: '이 컴퓨터에 git이 없어요',
  not_a_repo: 'git 저장소가 아니라 바뀐 줄을 볼 수 없어요',
  not_found: '없는 파일이에요',
  missing: '없는 파일이에요',
  not_file: '열 수 없는 파일이에요',
  secret_file: '비밀값이 든 파일은 열지 않아요',
  too_large: '너무 커서 보이지 않아요',
  not_text: '글이 아닌 파일이에요',
};
const CODE_BOOKS = new Map();
/** 처음부터 펴 두는 파일 수와, 저절로 펴지 않는 긴 변경 */
const CODE_OPEN = 6;
const CODE_LONG = 400;
/** 일하는 동안 다시 묻는 간격 */
const CODE_EVERY = 3_000;
let codeTimer = null;

const codeKey = (chatId, copy) => (copy ? `${chatId}/${copy}` : chatId);
/** 지금 보는 작업의 책. 후보를 고르기 전이면 후보마다 따로 */
function codeBook() {
  const key = codeKey(state.on.chatId, rivalCopy());
  if (!CODE_BOOKS.has(key))
    CODE_BOOKS.set(key, { round: 0, got: new Map(), open: new Map(), dirs: new Set() });
  return CODE_BOOKS.get(key);
}
function codeForget(chatId) {
  for (const key of [...CODE_BOOKS.keys()]) if (key.startsWith(chatId)) CODE_BOOKS.delete(key);
}

/** 본 것 하나. 없거나 낡았으면 묻는다: {value, why, busy} */
function codeSee(what, path = '') {
  const { chatId } = state.on;
  const copy = rivalCopy();
  const book = codeBook();
  const key = `${what}:${path}`;
  const one = book.got.get(key) ?? { value: null, why: null, round: -1, busy: false, el: null };
  book.got.set(key, one);
  // 목록에 폴더가 오기 전에는 core도 자리를 모른다
  if (one.round !== book.round && !one.busy && jobItem()?.place) {
    one.round = book.round;
    one.busy = true;
    send({ type: 'job', do: 'code', chatId, ...(copy ? { copy } : {}), what, path });
  }
  return one;
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function codeTake(msg) {
  const one = CODE_BOOKS.get(codeKey(msg.chatId, msg.copy))?.got.get(`${msg.what}:${msg.path}`);
  if (!one) return;
  one.busy = false;
  const text = JSON.stringify(msg.value);
  if (text !== one.text) one.el = null;
  one.text = text;
  one.value = msg.value;
  one.why = msg.refused ? (CODE_WHY[msg.refused] ?? '읽지 못했어요. 잠시 뒤 다시 해 주세요') : null;
}

function codeAgain(afresh = false) {
  clearTimeout(codeTimer);
  codeTimer = null;
  if (state.on.chatId) {
    const book = codeBook();
    book.round += 1;
    // 답이 오지 않은 물음도 다시 (core가 다시 시작했을 수 있다)
    if (afresh) for (const one of book.got.values()) one.busy = false;
  }
  render();
}

/** 대화에 소식이 왔다: 일하는 동안은 잠시 모아서, 끝나면 바로 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function codeStale(was, now) {
  if (state.kind !== 'code' || !now.chatId || document.visibilityState !== 'visible') return;
  if (was?.chatId === now.chatId && was.state === 'working' && now.state !== 'working') codeAgain();
  else if (now.state === 'working') codeTimer ??= setTimeout(codeAgain, CODE_EVERY);
}
window.addEventListener('focus', () => state.kind === 'code' && codeAgain(true));

const CODE_WORDS =
  'abstract|and|as|async|await|break|case|catch|class|const|continue|def|default|del|do|elif|else|enum|except|export|extends|false|False|final|finally|fn|for|from|func|function|if|impl|implements|import|in|interface|is|lambda|let|match|mod|mut|new|nil|None|not|null|or|package|pass|private|protected|pub|public|raise|readonly|return|self|static|struct|super|switch|this|throw|trait|true|True|try|type|typeof|undefined|use|val|var|void|while|with|yield';
const CODE_MARKS = (hash) =>
  new RegExp(
    `(\\/\\/.*$|\\/\\*.*?\\*\\/|<!--.*?-->${hash ? '|#.*$' : ''})|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)|\\b(${CODE_WORDS})\\b|\\b([A-Za-z_$][\\w$]*)(?=\\()`,
    'g',
  );
const CODE_PLAIN = /\.(md|txt|csv|log|lock)$/i;
const CODE_HASH = /\.(py|sh|bash|zsh|rb|ya?ml|toml|ini|conf)$|(^|\/)(Dockerfile|Makefile)$/i;
const CODE_KINDS = [null, 'rem', 'str', 'kw', 'fn'];

/** 한 줄을 색을 입힌 조각으로. 줄마다 따로 보므로 여러 줄에 걸친 주석 · 글자는 색이 빠질 수 있다 */
function codeLine(text, marks) {
  if (!marks) return [text];
  const out = [];
  let from = 0;
  for (const m of text.matchAll(marks)) {
    const kind = CODE_KINDS[m.slice(1).findIndex((g) => g !== undefined) + 1];
    if (m.index > from) out.push(text.slice(from, m.index));
    out.push(h('i', { class: `c-${kind}` }, m[0]));
    from = m.index + m[0].length;
  }
  out.push(text.slice(from));
  return out;
}
const codeMarks = (path) => (CODE_PLAIN.test(path) ? null : CODE_MARKS(CODE_HASH.test(path)));

function codeRow(kind, at, kids) {
  const sign = kind === 'add' ? '+' : kind === 'cut' ? '-' : ' ';
  return h('div', { class: `ln ${kind}` }, h('b', { 'data-n': at ?? '', 'data-s': sign }), kids);
}

function codeDiffBody(path, one) {
  const { value, why } = one;
  const said = why ?? (value?.why && CODE_WHY[value.why]);
  if (said) return h('div', { class: 'empty' }, said);
  if (!value) return h('div', { class: 'empty' }, '불러오는 중…');
  if (value.lines.length === 0) return h('div', { class: 'empty' }, '바뀐 줄이 없어요');
  const marks = codeMarks(path);
  one.el ??= h(
    'div',
    {
      ...{ class: 'code', tabindex: '0', role: 'region', 'aria-label': `${path}의 바뀐 줄` },
      ...noteHands(path),
    },
    h(
      'div',
      { class: 'code-in' },
      value.lines.map((l) =>
        l.kind === 'gap'
          ? h('div', { class: 'ln gap' }, '⋯')
          : codeRow(l.kind, l.at, codeLine(l.text, marks)),
      ),
      value.more && h('div', { class: 'ln gap' }, '길어서 앞부분만 보여요'),
    ),
  );
  return notePaint(one.el, path);
}

const codeCount = (f) => [
  f.plus > 0 && h('span', { class: 'plus' }, `+${f.plus}`),
  f.minus > 0 && h('span', { class: 'minus' }, `-${f.minus}`),
];

function codeFile(f, at, book) {
  const long = (f.plus ?? 0) + (f.minus ?? 0) > CODE_LONG;
  const open = book.open.get(f.path) ?? ((at < CODE_OPEN && !long && !f.secret) || noteHas(f.path));
  return h(
    'section',
    { class: 'df', 'data-path': f.path },
    h(
      'div',
      { class: 'df-h' },
      h(
        'button',
        {
          class: 'df-t',
          type: 'button',
          'aria-expanded': open ? 'true' : 'false',
          onclick: () => {
            book.open.set(f.path, !open);
            render();
          },
        },
        icon(open ? 'down' : 'right', 14),
        h('span', { title: f.path }, f.path),
        codeCount(f),
      ),
      f.kind !== 'deleted' && !f.secret && iconButton('out', '파일 열기', () => paneFile(f.path)),
    ),
    open &&
      (f.secret
        ? h('div', { class: 'empty' }, CODE_WHY.secret_file)
        : codeDiffBody(f.path, codeSee('lines', f.path))),
  );
}

/** 둘째 칸: 바뀐 파일을 이어서 */
// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
function codeDiffs() {
  const { value, why } = codeSee('changes');
  const files = value?.files ?? [];
  const place = jobItem()?.place;
  const against = place?.copy ? '시작할 때와 비교' : '마지막 커밋과 비교';
  return [
    h(
      'div',
      { class: 'pane-h' },
      rivalSelect(),
      h('span', null, why || !value ? '바뀐 줄' : `바뀐 파일 ${files.length}개 · ${against}`),
      files.length > 0 && noteCan() && h('span', { class: 'nt-tip' }, '줄 번호를 누르면 메모'),
      iconButton('sync', '새로 고침', () => codeAgain(true)),
    ),
    h(
      'div',
      { class: 'pane-b', 'data-keep': `diff-${state.on.chatId}` },
      why
        ? h('div', { class: 'empty pad' }, why)
        : !value
          ? h('div', { class: 'empty pad' }, '불러오는 중…')
          : files.length === 0
            ? h('div', { class: 'empty pad' }, '아직 바뀐 파일이 없어요')
            : files.map((f, i) => codeFile(f, i, codeBook())),
      value?.more && h('div', { class: 'empty pad' }, '바뀐 파일이 많아 500개까지만 보여요'),
      value && noteRest(files),
    ),
  ];
}

/** 둘째 칸: 파일 하나 */
// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
function codeRead(path) {
  const one = codeSee('read', path);
  const said = one.why ?? (one.value?.why && (CODE_WHY[one.value.why] ?? '읽지 못했어요'));
  const marks = codeMarks(path);
  if (one.value?.text != null)
    one.el ??= h(
      'div',
      { class: 'code', tabindex: '0', role: 'region', 'aria-label': path, ...noteHands(path) },
      h(
        'div',
        { class: 'code-in' },
        one.value.text
          .replace(/\n$/, '')
          .split('\n')
          .map((t, i) => codeRow('same', i + 1, codeLine(noteCut(t), marks))),
      ),
    );
  return [
    h('div', { class: 'pane-h' }, h('span', { title: path }, path)),
    h(
      'div',
      { class: 'pane-b', 'data-keep': `file-${state.on.chatId}-${path}` },
      said
        ? h('div', { class: 'empty pad' }, said)
        : one.el
          ? notePaint(one.el, path)
          : h('div', { class: 'empty pad' }, '불러오는 중…'),
    ),
  ];
}
