// "Moda 일" 탭 맨 위의 할 일 카드 (docs/허브.md 8q장): core의 todos{items[{id, version, title, detail, notes, sources, places, folder, copy, stage, chatId}], busy, dropped, error}.
// 누르면 todo{do, id, version, folder?}. 카드에 보이는 것이 새 세션이 받는 전부다. app.js보다 먼저 읽힌다
const TODO_SHOWN = 3;
let todoAll = false;
/** 폴더를 모르는 카드의 입력 칸. 하나씩 계속 쓴다: 다시 그려도 치던 글이 남는다 */
const todoFolders = new Map();

const todoTell = (what, card, more = {}) =>
  send({ type: 'todo', do: what, id: card.id, version: card.version, ...more });

function todoButton(label, onclick, main = false) {
  const b = setupButton(label, onclick, main);
  b.disabled = Boolean(state.todos.busy);
  return b;
}

function todoFolder(card) {
  const kept = todoFolders.get(card.id);
  if (kept) return kept;
  const input = h('input', {
    class: 'field',
    type: 'text',
    list: 'todo-folders',
    spellcheck: 'false',
    maxlength: 500,
    placeholder: '파일을 고칠 일이면 폴더',
    'aria-label': '일할 폴더',
  });
  todoFolders.set(card.id, input);
  return input;
}

/** 파일 쓰기를 준 폴더들 */
const todoChoices = () =>
  (state.status?.grants ?? [])
    .filter((g) => g.hand === 'files' && g.mode === 'write' && !g.localOff && g.target)
    .map((g) => h('option', { value: g.target }));

/** 어디서 하는지. 시작하기 전에 보인다 */
function todoWhere(card) {
  if (state.status?.paused) return '멈춰 뒀어요. 다시 켜면 시작할 수 있어요';
  if (!card.folder) return null;
  if (card.copy === null) return `${card.folder} · 볼 수 없는 폴더예요. 권한을 확인해 주세요`;
  return `${card.folder} · ${card.copy ? '저장소의 사본에서 해요' : '이 폴더에서 바로 해요'}`;
}

function todoFacts(label, lines, code = false) {
  if (lines.length === 0) return null;
  return h(
    'div',
    { class: 'todo-facts' },
    h('span', null, label),
    h(
      'div',
      null,
      lines.map((t) => h(code ? 'code' : 'div', null, t)),
    ),
  );
}

function todoReady(card) {
  const input = card.folder ? null : todoFolder(card);
  const where = todoWhere(card);
  const blocked = Boolean(state.status?.paused || (card.folder && card.copy === null));
  const start = todoButton(
    state.todos.busy === card.id ? '보내는 중' : '시작',
    () => todoTell('start', card, input?.value.trim() ? { folder: input.value.trim() } : {}),
    true,
  );
  start.disabled ||= blocked;
  return h(
    'div',
    { class: 'card todo', role: 'group', 'aria-label': card.title },
    h('div', { class: 'h2' }, card.title),
    h('div', { class: 'todo-text' }, card.detail),
    todoFacts('덧붙인 말', card.notes),
    todoFacts('근거', card.sources),
    todoFacts('볼 코드', card.places, true),
    input,
    where && h('div', { class: 'note' }, where),
    h(
      'div',
      { class: 'todo-ft' },
      start,
      todoButton('안 함', () => todoTell('drop', card)),
    ),
  );
}

/** 시작한 카드는 한 줄 */
function todoBegun(card) {
  const check = card.stage === 'check';
  return workRow(
    card.title,
    check ? '확인할 것' : '하는 중',
    h(
      'span',
      { class: 'todo-ft' },
      card.chatId && workWeb('보기', card.chatId),
      check && todoButton('끝냄', () => todoTell('finish', card), true),
    ),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: works.js가 부른다
function todoSection() {
  const t = state.todos;
  if (!t || (t.items.length === 0 && !t.dropped && !t.error)) return null;
  for (const id of todoFolders.keys())
    if (!t.items.some((i) => i.id === id && i.stage === 'ready')) todoFolders.delete(id);
  const ready = t.items.filter((i) => i.stage === 'ready');
  const shown = todoAll ? ready : ready.slice(0, TODO_SHOWN);
  const more = ready.length - shown.length;
  // 아래 "지금"에 보이는 세션은 두 번 보이지 않는다
  const now = (state.works?.items ?? []).filter((i) => i.state === 'working').map((i) => i.chatId);
  return h(
    'div',
    { class: 'todos' },
    h('div', { class: 'lab' }, '할 일'),
    t.error && h('div', { class: 'note bad', role: 'alert' }, t.error),
    t.items.filter((i) => i.stage === 'check').map(todoBegun),
    shown.map(todoReady),
    more > 0 &&
      setupButton(`${more}장 더 보기`, () => {
        todoAll = true;
        render();
      }),
    t.items.filter((i) => i.stage === 'doing' && !now.includes(i.chatId)).map(todoBegun),
    t.dropped &&
      workRow(
        t.dropped.title,
        '안 하기로 했어요',
        todoButton('되돌리기', () => todoTell('reopen', t.dropped)),
      ),
    h('datalist', { id: 'todo-folders' }, todoChoices()),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const todoTyping = (el) => [...todoFolders.values()].includes(el);
