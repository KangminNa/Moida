// 바뀐 줄 · 파일에 메모를 그리고 받는다 (docs/허브.md 5d-5장). 메모의 규칙은 notes.js. app.js보다 먼저 읽힌다.
// 줄 번호를 누르거나 끌면, 또는 코드에서 ↑↓(Shift로 여러 줄)와 Enter로 그 아래에 쓰는 칸이 열린다.
// 코드 요소는 code.js가 만들어 두고 계속 쓰므로, 화면을 그릴 때마다 메모만 떼었다 다시 끼운다
let noteDrag = null;
let noteOpenList = false;

const noteWhere = ({ line, to }) => (to > line ? `${line}–${to}번째 줄` : `${line}번째 줄`);
/** 메모를 달 수 있는 줄: 지운 줄과 빠진 자리는 지금 파일에 없다 */
const noteRow = (el) =>
  el?.classList.contains('ln') && !el.classList.contains('cut') && !el.classList.contains('gap');
const noteAt = (row) => Number(row.firstChild.dataset.n);

/** 두 줄 사이의 줄들. 빠진 자리를 넘지 않는다 */
function noteSpan(from, to) {
  const all = [...from.parentElement.children];
  const step = all.indexOf(to) < all.indexOf(from) ? -1 : 1;
  const rows = [];
  for (let i = all.indexOf(from); i >= 0 && i < all.length; i += step) {
    if (all[i].classList.contains('gap')) break;
    if (noteRow(all[i])) rows.push(all[i]);
    if (all[i] === to) break;
  }
  return step < 0 ? rows.reverse() : rows;
}

function notePick(box, rows) {
  for (const el of box.querySelectorAll('.nt-pick')) el.classList.remove('nt-pick');
  for (const row of rows) row.classList.add('nt-pick');
}

/** 고른 줄들에 쓰는 칸을 연다. 앞의 칸에 쓰던 글은 버리지 않고 모은다 */
function noteStart(path, rows) {
  if (rows.length === 0) return;
  const book = noteBook();
  noteKeep(book);
  const [line, to] = [noteAt(rows[0]), noteAt(rows.at(-1))];
  noteWrite(book, { path, line, to, quote: noteQuote(rows.map((r) => r.textContent)) });
}

function noteWrite(book, spot, note = null) {
  const input = h('textarea', {
    class: 'box-in',
    rows: 2,
    placeholder: '어떻게 고칠까요?',
    'aria-label': `${noteWhere(spot)} 메모`,
    oninput: () => {
      noteGrow(input);
      input.closest('.nt-w')?.querySelector('.nt-do')?.replaceWith(noteDo(book));
    },
    onkeydown: (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        noteShut(book);
      }
      if (e.key !== 'Enter' || e.shiftKey) return;
      e.preventDefault();
      noteDone(book, e.metaKey || e.ctrlKey);
    },
  });
  input.value = note?.body ?? '';
  book.form = { ...spot, note, input };
  render();
  noteGrow(input);
  input.focus({ preventScroll: true });
  input.closest('.nt-w')?.scrollIntoView({ block: 'nearest' });
}

function noteGrow(input) {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
}

function noteShut(book) {
  book.form = null;
  render();
}

/** 쓰는 칸의 글을 메모로 만들 수 없는 까닭. 빈 글이면 '' */
function noteWrong(book) {
  const { input, note } = book.form;
  const body = input.value.trim();
  if (body === '') return '';
  if (body.length > NOTE_MAX) return `메모 하나는 ${NOTE_MAX}자까지예요`;
  const full = !note && noteReady().length >= NOTES_MAX;
  return full ? `메모는 ${NOTES_MAX}개까지 모아요` : null;
}

/** 쓰는 칸의 글을 메모로. 만들 수 없으면 null */
function noteMade(book) {
  if (noteWrong(book) !== null) return null;
  const { path, line, to, quote, note, input } = book.form;
  const id = note?.id ?? crypto.randomUUID();
  const made = { id, path, line, to, quote, body: input.value.trim(), at: Date.now(), sent: null };
  book.form = null;
  notePut(made);
  return made;
}

function noteKeep(book) {
  if (book.form) noteMade(book);
}

function noteDone(book, now) {
  const made = noteMade(book);
  if (!made) return;
  if (now) noteGo([made]);
  else render();
}

const noteButton = (label, kind, onclick, disabled = false) =>
  h('button', { class: `btn ${kind} small`, type: 'button', disabled, onclick }, label);

function noteDo(book) {
  const wrong = noteWrong(book);
  const off = wrong !== null;
  const sending = state.job?.state === 'sending';
  return h(
    'div',
    { class: 'nt-do' },
    h('span', { class: 'nt-why', role: 'status' }, wrong),
    noteButton('닫기', 'soft', () => noteShut(book)),
    noteButton('모으기', 'soft', () => noteDone(book, false), off),
    noteButton('바로 보내기', 'accent', () => noteDone(book, true), off || sending),
  );
}

const NOTE_FATE = { changed: '이 줄이 바뀌었어요', same: '이 줄은 그대로예요' };

/** rest면 바뀐 파일 목록에 없는 파일이다: 고칠 때 그 파일을 연다 */
function noteCard(note, spot, fate, rest = false) {
  const drop = () => {
    noteDrop([note.id]);
    render();
  };
  if (note.sent)
    return h(
      'div',
      { class: 'nt-w' },
      h(
        'small',
        null,
        `${noteWhere(spot)} · 보낸 메모`,
        !fate && iconButton('x', '보낸 메모 지우기', drop),
      ),
      h('p', null, note.body),
      fate &&
        h(
          'div',
          { class: 'nt-do' },
          h('span', { class: `nt-fate ${fate}` }, NOTE_FATE[fate]),
          fate === 'same' && noteButton('다시 보내기', 'soft', () => noteGo([note])),
          noteButton('확인했어요', 'soft', drop),
        ),
    );
  const edit = () => {
    const book = noteBook();
    noteKeep(book);
    if (rest) paneFile(note.path);
    noteWrite(book, { path: note.path, line: spot.line, to: spot.to, quote: note.quote }, note);
  };
  return h(
    'div',
    { class: 'nt-w' },
    h('small', null, `${noteWhere(spot)} · 메모`, iconButton('x', '메모 지우기', drop)),
    h(
      'button',
      { class: 'nt-body', type: 'button', title: '메모 고치기', onclick: edit },
      note.body,
    ),
  );
}

/** 코드 요소에 이 파일의 메모를 끼운다 */
// biome-ignore lint/correctness/noUnusedVariables: code.js가 부른다
function notePaint(box, path) {
  const can = noteCan();
  box.classList.toggle('nt', can);
  for (const old of box.querySelectorAll('.nt-w')) old.remove();
  for (const row of box.querySelectorAll('.nt-on')) row.classList.remove('nt-on');
  if (!can) return box;
  const { list, form } = noteBook();
  const open = form?.path === path ? form : null;
  const notes = list.filter((n) => n.path === path && n.id !== open?.note?.id);
  if (notes.length === 0 && !open) return box;
  const file = noteFile(path);
  const inside = box.firstChild;
  const rows = new Map();
  for (const row of inside.children) if (noteRow(row)) rows.set(noteAt(row), row);
  /** 그 줄 아래, 먼저 끼운 메모의 다음에. 보이지 않는 줄이면 파일 끝에 */
  const put = (spot, card) => {
    for (let n = spot.line; n <= spot.to; n++) rows.get(n)?.classList.add('nt-on');
    let after = rows.get(spot.to) ?? inside.lastChild;
    while (after.nextSibling?.classList.contains('nt-w')) after = after.nextSibling;
    after.after(card);
  };
  for (const note of notes) {
    const spot = noteSpot(note, file.rows);
    put(spot, noteCard(note, spot, note.sent && noteFate(note, file, spot)));
  }
  if (open) {
    const spot = noteSpot(open, file.rows);
    const card = h('div', { class: 'nt-w on' }, h('small', null, noteWhere(spot)), open.input);
    card.append(noteDo(noteBook()));
    put(spot, card);
  }
  return box;
}

/** 코드 요소가 받는 손짓: 줄 번호 누르기 · 끌기, 키보드 */
// biome-ignore lint/correctness/noUnusedVariables: code.js가 부른다
const noteHands = (path) => ({
  onpointerdown: (e) => {
    const row = e.target.closest('b') && e.target.closest('.ln');
    if (e.button !== 0 || !noteRow(row) || !noteCan()) return;
    e.preventDefault();
    const box = e.currentTarget;
    noteDrag = { path, box, from: row, rows: [row] };
    notePick(box, [row]);
  },
  onkeydown: (e) => {
    if (e.target !== e.currentTarget || !noteCan()) return;
    const box = e.currentTarget;
    const picked = [...box.querySelectorAll('.nt-pick')];
    if (e.key === 'Enter' && picked.length > 0) {
      e.preventDefault();
      notePick(box, []);
      noteStart(path, picked);
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    noteMove(box, picked, e.key === 'ArrowDown', e.shiftKey);
  },
  // 화면을 다시 그리면 잠깐 포커스가 빠졌다 돌아온다
  onblur: ({ currentTarget: box }) =>
    setTimeout(() => !noteDrag && document.activeElement !== box && notePick(box, [])),
});

function noteMove(box, picked, down, more) {
  const next = (row) => {
    let to = down ? row.nextElementSibling : row.previousElementSibling;
    while (to && !noteRow(to)) to = down ? to.nextElementSibling : to.previousElementSibling;
    return to ?? row;
  };
  const first = [...box.firstChild.children].find(noteRow);
  if (!first) return;
  const edge = picked[down ? picked.length - 1 : 0];
  const to = edge ? next(edge) : first;
  notePick(box, more && edge ? noteSpan(picked[down ? 0 : picked.length - 1], to) : [to]);
  to.scrollIntoView({ block: 'nearest' });
}

const noteHas = (path) => noteCan() && noteBook().list.some((n) => n.path === path);

/** 바뀐 파일 목록에 없는 파일의 메모들 (되돌렸거나 파일 탭에서 달았다) */
// biome-ignore lint/correctness/noUnusedVariables: code.js가 부른다
function noteRest(files) {
  if (!noteCan()) return [];
  const paths = new Set(noteBook().list.map((n) => n.path));
  for (const f of files) paths.delete(f.path);
  return [...paths].map((path) => {
    const file = noteFile(path);
    const cards = noteBook().list.filter((n) => n.path === path);
    return h(
      'section',
      { class: 'df', 'data-path': path },
      h(
        'div',
        { class: 'df-h' },
        h('button', { class: 'df-t', type: 'button', onclick: () => paneFile(path) }, path),
      ),
      cards.map((n) => {
        const spot = noteSpot(n, file.rows);
        return noteCard(n, spot, n.sent && noteFate(n, file, spot), true);
      }),
    );
  });
}

// 끄는 사이 화면을 다시 그려도 이어지게 창에서 듣는다
window.addEventListener('pointermove', (e) => {
  if (!noteDrag) return;
  const row = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.ln');
  if (!row || row.parentElement !== noteDrag.from.parentElement) return;
  noteDrag.rows = noteSpan(noteDrag.from, row);
  notePick(noteDrag.box, noteDrag.rows);
});
window.addEventListener('pointerup', () => {
  if (!noteDrag) return;
  const { path, box, rows } = noteDrag;
  noteDrag = null;
  notePick(box, []);
  noteStart(path, rows);
});
window.addEventListener('pointercancel', () => {
  if (noteDrag) notePick(noteDrag.box, []);
  noteDrag = null;
});

/** 입력 칸 위: 함께 보낼 메모들 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function noteBar() {
  const notes = noteFresh(noteReady());
  if (notes.length === 0) return null;
  const at = (n) => `${folderName(n.path)} ${noteLines(n).replace('-', '–')}`;
  const drop = (n) => () => {
    noteDrop([n.id]);
    render();
  };
  const item = (n) => [
    h(
      'button',
      { class: 'nt-go', type: 'button', title: n.path, onclick: () => paneDiff(n.path) },
      at(n),
    ),
    h('span', null, n.body),
    iconButton('x', `${at(n)} 메모 빼기`, drop(n)),
  ];
  const [first, ...rest] = notes;
  const label = h('b', null, `메모 ${notes.length}개`);
  if (rest.length === 0) return h('div', { class: 'nt-bar' }, h('div', null, label, item(first)));
  return h(
    'div',
    { class: 'nt-bar' },
    h(
      'button',
      {
        class: 'nt-more',
        type: 'button',
        'aria-expanded': noteOpenList ? 'true' : 'false',
        onclick: () => {
          noteOpenList = !noteOpenList;
          render();
        },
      },
      label,
      h('span', null, `${at(first)} 외 ${rest.length}곳`),
      icon(noteOpenList ? 'down' : 'right', 13),
    ),
    noteOpenList && notes.map((n) => h('div', null, item(n))),
  );
}
