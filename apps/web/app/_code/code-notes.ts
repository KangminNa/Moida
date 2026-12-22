// 줄 메모와 저장하지 않은 글 (O3 2026-12-22, docs/허브.md 5o). 서버에는 두지 않고 이 브라우저 탭에만 남긴다

/** 한 번에 보내는 메모 수 (서버 ChatNotes.MAX) */
export const NOTES_MAX = 30;
export const NOTE_MAX = 2000;
/** 메모에 붙이는 코드 (서버 ChatNotes.QUOTE_MAX) */
const QUOTE_MAX = 1000;

export type CodeNote = {
  id: string;
  path: string;
  line: number;
  /** 여러 줄이면 끝 줄 */
  to: number | null;
  /** 적을 때 그 줄의 코드 */
  quote: string;
  body: string;
};

/** 저장하지 않은 글. sha는 고치기 시작한 내용의 것 */
export type CodeDraft = { sha: string; text: string };

export type CodeDesk = {
  notes: readonly CodeNote[];
  drafts: Readonly<Record<string, CodeDraft>>;
};

export const EMPTY_DESK: CodeDesk = { notes: [], drafts: {} };

/** CRLF 파일도 편집기에서는 \n이다. 저장할 때 원래 줄바꿈은 앱이 되살린다 */
export function plainBreaks(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** 그 줄들의 코드 (길면 자른다) */
export function quoteOf(text: string, line: number, to: number | null): string {
  return text
    .split('\n')
    .slice(line - 1, to ?? line)
    .join('\n')
    .slice(0, QUOTE_MAX);
}

/** 메모의 지금 자리: 그사이 줄이 밀렸으면 같은 코드가 있는 가장 가까운 줄. 없으면 적은 줄 그대로 */
export function placeOf(text: string, note: Pick<CodeNote, 'line' | 'quote'>): number {
  const lines = text.split('\n');
  const first = note.quote.split('\n')[0] ?? '';
  const near = Math.min(Math.max(note.line, 1), lines.length);
  if (first.trim() === '') return near;
  for (let far = 0; far < lines.length; far++)
    for (const at of [note.line - far, note.line + far]) if (lines[at - 1] === first) return at;
  return near;
}

/** 같은 id면 바꾸고, 글이 비었으면 지운다 */
export function putNote(desk: CodeDesk, note: CodeNote): CodeDesk {
  const others = desk.notes.filter((n) => n.id !== note.id);
  if (note.body.trim() === '') return { ...desk, notes: others };
  const notes = [...others, note].sort(
    (a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.id.localeCompare(b.id),
  );
  return { ...desk, notes };
}

export function putDraft(desk: CodeDesk, path: string, draft: CodeDraft | null): CodeDesk {
  const { [path]: _, ...drafts } = desk.drafts;
  return { ...desk, drafts: draft ? { ...drafts, [path]: draft } : drafts };
}

/** 저장한 뒤: 보내는 사이 더 고치지 않았으면 비우고, 고쳤으면 저장한 내용 위에서 잇는다 */
export function afterSave(desk: CodeDesk, path: string, sent: string, sha: string): CodeDesk {
  const now = desk.drafts[path];
  if (!now || now.text === sent) return putDraft(desk, path, null);
  return putDraft(desk, path, { sha, text: now.text });
}
