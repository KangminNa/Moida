// 바뀐 줄에 다는 메모 (docs/허브.md 5d-5장). 모은 메모를 말 하나로 묶어 연 작업의 Moda에게 보낸다. 그리는 것은 note-view.js.
// 서버에는 두지 않고 이 컴퓨터에만 남긴다(localStorage). 작업마다 책 하나: {list, form}. app.js보다 먼저 읽힌다.
// 메모 = {id, path, line, to, quote[줄들], body, at, sent}. sent는 보내기 전이면 null, 보냈으면 {times, step?}이고
// times는 보낼 때 그 코드가 파일에 있던 수다: 회차가 끝난 뒤 줄었으면 그 줄이 바뀐 것이다 (AI 없이)
const NOTES_KEY = 'moida.notes';
/** 한 번에 보내는 메모 수 · 하나의 글자 수 · 붙이는 코드의 글자 수 (서버 ChatNotes와 같다) */
const NOTES_MAX = 30;
const NOTE_MAX = 2000;
const NOTE_QUOTE = 1000;
/** 한 줄은 바뀐 줄 보기(core의 CodeLines)와 같은 데서 자른다 */
const NOTE_WIDE = 500;
/** 남겨 두는 작업 수와, 확인하지 않은 보낸 메모를 두는 날 */
const NOTE_WORKS = 40;
const NOTE_DAYS = 14;
const NOTES = noteLoad();

const noteCut = (row) => {
  const text = row.replace(/\r$/, '');
  return text.length > NOTE_WIDE ? `${text.slice(0, NOTE_WIDE)}…` : text;
};

function noteLoad() {
  const books = new Map();
  try {
    const old = Date.now() - NOTE_DAYS * 86_400_000;
    for (const [chatId, list] of JSON.parse(localStorage.getItem(NOTES_KEY) ?? '[]')) {
      const kept = list.filter(
        (n) => typeof n.body === 'string' && n.quote?.length > 0 && (!n.sent || n.at > old),
      );
      // 보내던 중에 꺼졌으면 보낸 것으로 본다: 다시 보내기는 사람이 고른다
      for (const n of kept) if (n.sent) delete n.sent.step;
      if (kept.length > 0) books.set(chatId, { list: kept, form: null });
    }
  } catch {
    // 읽지 못하면 처음부터
  }
  return books;
}

function noteSave() {
  const works = [...NOTES].filter(([, b]) => b.list.length > 0).map(([id, b]) => [id, b.list]);
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(works.slice(-NOTE_WORKS)));
  } catch {
    // 저장하지 못하면 이 창을 닫을 때까지만
  }
}

/** 로그아웃: 다른 사람이 볼 수 있다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function noteClear() {
  NOTES.clear();
  noteSave();
}

function noteBook(chatId = state.on.chatId) {
  if (!NOTES.has(chatId)) NOTES.set(chatId, { list: [], form: null });
  return NOTES.get(chatId);
}

/** 앱에서 이어 말할 수 있는 코드 작업인가. 후보를 고르는 중이면 아직 아니다 */
const noteCan = () =>
  state.kind === 'code' && state.on.chatId !== null && Boolean(jobAsks()) && !rivalOpen();

/** 아직 보내지 않은 메모 */
const noteReady = () => (noteCan() ? noteBook().list.filter((n) => !n.sent) : []);

/** 붙일 코드: 온전한 줄만 */
function noteQuote(rows) {
  const quote = [];
  let left = NOTE_QUOTE;
  for (const row of rows) {
    if (quote.length > 0 && row.length + 1 > left) break;
    quote.push(row);
    left -= row.length + 1;
  }
  return quote;
}

/** 이 코드가 있는 줄들 */
const noteHits = (rows, quote) =>
  rows.flatMap((_, i) => (quote.every((q, k) => rows[i + k] === q) ? [i + 1] : []));

/** 메모의 지금 자리. 줄이 밀렸으면 같은 코드가 있는 가장 가까운 줄, 없으면 첫 줄이 같은 데, 그것도 없으면 적은 자리 */
function noteSpot(note, rows) {
  const long = note.to - note.line;
  if (!rows) return { line: note.line, to: note.to, times: null };
  const near = (list) =>
    list.length > 0
      ? list.reduce((a, b) => (Math.abs(b - note.line) < Math.abs(a - note.line) ? b : a))
      : null;
  const hits = noteHits(rows, note.quote);
  const line =
    near(hits) ??
    (note.quote[0].trim() === '' ? null : near(noteHits(rows, note.quote.slice(0, 1)))) ??
    Math.min(note.line, rows.length);
  return { line, to: Math.min(line + long, rows.length), times: hits.length };
}

/** 파일의 지금 줄들: {rows, fresh, gone}. 아직 받지 못했거나 열 수 없는 파일이면 rows가 null */
function noteFile(path) {
  const one = codeSee('read', path);
  const { value } = one;
  if (value && value.text != null)
    value.rows ??= value.text.replace(/\n$/, '').split('\n').map(noteCut);
  const gone = value?.why === 'missing' || one.why === CODE_WHY.not_found;
  const fresh = !one.busy && one.round === codeBook().round && (gone || !one.why);
  return { rows: value?.rows ?? null, fresh, gone };
}

/** 보낸 메모의 줄이 바뀌었나: changed · same. 아직 모르면 null */
function noteFate(note, file, spot) {
  const { times, step } = note.sent;
  const ended = ['done', 'question', 'failed'].includes(state.job?.state);
  if (step || !ended || !file.fresh || !times) return null;
  if (file.gone) return 'changed';
  if (spot.times === null) return null;
  return spot.times < times ? 'changed' : 'same';
}

const noteLines = ({ line, to }) => (to > line ? `${line}-${to}` : `${line}`);

/** 메모 하나의 글. 서버의 ChatNotes와 같은 모양: 자리 · 코드 · 하라는 말 */
function noteOne(note) {
  const head = `${note.path}:${noteLines(note)}`;
  const quote = note.quote.join('\n');
  if (quote.trim() === '') return `${head}\n${note.body}`;
  // 코드 안의 ```보다 긴 울타리로 감싼다
  const longest = Math.max(2, ...(quote.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${head}\n${fence}\n${quote}\n${fence}\n${note.body}`;
}

const noteJoin = (text, notes) =>
  [text, ...notes.map(noteOne)].filter((part) => part !== '').join('\n\n');

/** 보낼 말. said는 사람이 쓴 글만: 붙인 코드에 적힌 말을 사람이 시킨 것으로 읽지 않게 */
const noteFields = (text, notes) =>
  notes.length === 0
    ? { text }
    : {
        text: noteJoin(text, notes),
        said: [text, ...notes.map((n) => n.body)].filter((part) => part !== '').join('\n'),
      };

/** 지금 자리로 고쳐 보낸 것으로 적는다. 서버가 받지 않으면 noteTake가 되돌린다 */
function noteSent(notes) {
  for (const note of notes) {
    const { line, to, times } = noteSpot(note, noteFile(note.path).rows);
    Object.assign(note, { line, to, at: Date.now(), sent: { times: times ?? 1, step: 'asked' } });
  }
  noteSave();
}

/** 줄이 밀렸으면 지금 줄 번호로 */
const noteFresh = (notes) =>
  notes.map((n) => ({ ...n, ...noteSpot(n, noteFile(n.path).rows), times: undefined }));

/** 이 메모들만 바로 보낸다. 다른 메모와 쓰던 글은 그대로 둔다 */
function noteGo(notes) {
  if (!noteCan() || state.job?.state === 'sending') return;
  send({ type: 'job', do: 'send', ...noteFields('', noteFresh(notes)), ...placeWish() });
  noteSent(notes);
  state.follow = true;
  render();
}

/** 보낸 말의 소식: 서버가 받았으면 보낸 것이고, 받지 않았으면 다시 모은 메모로. opened는 이 작업을 막 열었을 때 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function noteTake({ chatId, state: now, error }, opened) {
  const going = (NOTES.get(chatId)?.list ?? []).filter((n) => n.sent?.step);
  if (going.length === 0) return;
  for (const note of going) {
    if (now === 'sending') note.sent.step = 'sending';
    else if (error && !opened) note.sent = null;
    else if (opened || note.sent.step === 'sending') delete note.sent.step;
  }
  noteSave();
}

/** 메모를 모은다. 같은 id면 바꾸고 자리 순으로 */
function notePut(note) {
  const book = noteBook();
  book.list = [...book.list.filter((n) => n.id !== note.id), note].sort(
    (a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.at - b.at,
  );
  noteSave();
}

function noteDrop(ids) {
  const book = noteBook();
  book.list = book.list.filter((n) => !ids.includes(n.id));
  noteSave();
}
