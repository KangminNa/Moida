'use client';

import { HocuspocusProvider } from '@hocuspocus/provider';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { Markdown } from '@tiptap/markdown';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useId, useState } from 'react';
import * as Y from 'yjs';
import type { Suggestion } from '../types';
import { caretSlot, collabUrl, renderCaret } from './collab-url';
import { EditorToolbar } from './EditorToolbar';
import { SuggestionPane } from './SuggestionPane';

/** 제안 닫기 (W3e-1): 받은 · 버린 문단 수. 서버에 적는 것은 부른 쪽이 */
export type CloseSuggestion = (suggestion: Suggestion, accepted: number, dropped: number) => void;

/** 버전 저장: 본문(md) · 바꾼 것 → 새 판 번호 (실패면 null, 오류는 부른 쪽이 보인다) */
export type SaveVersion = (body: string, note: string) => Promise<number | null>;

/** 붙은 상태 */
type Link = 'connecting' | 'synced' | 'readonly' | 'denied' | 'offline';

const LINK_LABELS: Readonly<Record<Link, string>> = {
  connecting: '연결 중',
  synced: '같이 쓰는 중',
  readonly: '보기만',
  denied: '열 수 없는 글이에요',
  offline: '연결이 끊겼어요. 다시 붙는 중',
};

/** 문서에서 쓰는 이름: 본문은 Tiptap 기본 칸(default), 판 번호는 meta.baseN (서버가 함께 저장한다) */
const META = 'meta';
const BASE_N = 'baseN';
const NOTE_MAX = 300;

// 글 같이 쓰기 (docs/작업장.md 13.1): 문서 item:<결과물 id>(작업의 글) · drive:<파일 id>(파일 D2의 문서)에 붙어 여럿이 함께 고친다.
// 쓰는 중 상태는 서버가 덮어써 두고, "버전 저장"을 눌러야 md 판이 생긴다. 처음 여는 사람만 마지막 판으로 채우고,
// 문서가 출발한 판보다 새 판이 있으면 위에 알린다 (자동으로 덮지 않는다). 되돌리기는 사람마다 (Yjs)
/** 연결 하나: 문서와 그 문서의 연결 (닫을 때 함께 끝낸다) */
type Session = { doc: Y.Doc; provider: HocuspocusProvider };

/** 편집기를 열 때 연결을 만들고 닫을 때 끊는다 (화면이 두 번 붙어도 연결은 한 번에 하나) */
export function CollabEditor(props: Omit<Parameters<typeof CollabSession>[0], 'session'>) {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: collabUrl(),
      name: props.doc,
      document: doc,
      token: 'cookie',
    });
    setSession({ doc, provider });
    return () => {
      setSession(null);
      provider.destroy();
      doc.destroy();
    };
  }, [props.doc]);
  if (!session) return <p className="label-mono loading">불러오는 중…</p>;
  return <CollabSession {...props} session={session} />;
}

function CollabSession({
  session,
  latest,
  readOnly,
  who,
  busy,
  problem,
  onSave,
  onClose,
  suggestions = [],
  onCloseSuggestion,
}: {
  /** 같이 쓰는 문서의 이름: 작업의 글은 item:<결과물 id>, 파일의 문서는 drive:<파일 id> */
  doc: string;
  /** 지금 마지막 판 (번호 · md) */
  latest: { n: number; body: string };
  /** 권한으로 정한 읽기 전용 (서버도 막는다) */
  readOnly: boolean;
  /** 커서에 보일 이름 */
  who: string;
  busy: boolean;
  problem: string | null;
  onSave: SaveVersion;
  onClose: () => void;
  /** 열린 AI 제안들 (W3e-1, 먼저 온 것부터). 없으면 제안 칸을 그리지 않는다 */
  suggestions?: readonly Suggestion[];
  onCloseSuggestion?: CloseSuggestion;
  session: Session;
}) {
  const id = useId();
  const [link, setLink] = useState<Link>('connecting');
  const [baseN, setBaseN] = useState<number | null>(null);
  const [people, setPeople] = useState<readonly (readonly [number, string])[]>([]);
  const [note, setNote] = useState('');
  const [tooLong, setTooLong] = useState(false);
  const [pickedSuggestion, setPickedSuggestion] = useState<string | null>(null);
  const { doc, provider } = session;
  const editable = !readOnly && link === 'synced';

  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      Markdown,
      Collaboration.configure({ document: doc }),
      CollaborationCaret.configure({
        provider,
        user: { name: who, slot: caretSlot(who) },
        render: renderCaret,
        selectionRender: (user) => ({
          class: `caret-selection caret-${caretSlot(String(user.name))}`,
        }),
      }),
    ],
    editorProps: { attributes: { class: 'collab-body', 'aria-label': '글 본문' } },
  });

  useEffect(() => {
    const meta = doc.getMap(META);
    const readBase = () => {
      const n = meta.get(BASE_N);
      setBaseN(typeof n === 'number' ? n : null);
    };
    meta.observe(readBase);
    const readPeople = () =>
      setPeople(
        [...(provider.awareness?.getStates() ?? new Map())].flatMap(([client, state]) => {
          const name = (state.user as { name?: unknown } | undefined)?.name;
          return typeof name === 'string' ? [[client as number, name] as const] : [];
        }),
      );
    provider.awareness?.on('change', readPeople);
    provider.on('authenticationFailed', () => setLink('denied'));
    provider.on('status', ({ status }: { status: string }) => {
      if (status === 'disconnected') setLink((l) => (l === 'denied' ? l : 'offline'));
    });
    provider.on('stateless', ({ payload }: { payload: string }) => {
      if (payload.includes('too_long')) setTooLong(true);
    });
    const synced = () => {
      readBase();
      readPeople();
      setLink(provider.authorizedScope === 'readonly' ? 'readonly' : 'synced');
    };
    provider.on('synced', synced);
    if (provider.isSynced) synced();
    return () => {
      meta.unobserve(readBase);
      provider.awareness?.off('change', readPeople);
      provider.off('synced', synced);
    };
  }, [doc, provider]);

  // 처음 여는 사람만 마지막 판으로 채운다 (비어 있고 · 나 혼자일 때. 둘이 함께 채우면 글이 두 번 들어간다)
  useEffect(() => {
    if (!editor || link !== 'synced') return;
    editor.setEditable(!readOnly);
    const alone = (provider.awareness?.getStates().size ?? 1) <= 1;
    if (doc.getMap(META).get(BASE_N) === undefined && editor.isEmpty && alone) {
      editor.commands.setContent(latest.body, { contentType: 'markdown' });
      doc.getMap(META).set(BASE_N, latest.n);
    }
  }, [editor, link, readOnly, provider, doc, latest]);

  /** 새 판으로 바꾸기: 쓰는 중 내용을 그 판으로 (Ctrl+Z로 되돌린다) */
  function takeLatest() {
    if (!editor) return;
    editor.commands.setContent(latest.body, { contentType: 'markdown' });
    doc.getMap(META).set(BASE_N, latest.n);
  }

  async function save() {
    if (!editor) return;
    const n = await onSave(editor.getMarkdown(), note.trim());
    if (n === null) return;
    doc.getMap(META).set(BASE_N, n);
    setNote('');
  }

  const behind = baseN !== null && latest.n > baseN;
  const suggestion = suggestions.find((s) => s.id === pickedSuggestion) ?? suggestions[0] ?? null;
  return (
    <section className="panel stack" aria-label="같이 쓰기">
      <div className="row">
        <span className="pill">{LINK_LABELS[link]}</span>
        {people.map(([client, name]) => (
          <span key={client} className={`chip caret-${caretSlot(name)}`}>
            {name}
          </span>
        ))}
      </div>
      {behind && (
        <div className="row note" role="status">
          <span>
            새 버전 v{latest.n}이 있어요 (지금 글은 v{baseN}에서 시작)
          </span>
          {editable && (
            <button type="button" className="ghost" onClick={takeLatest}>
              그 버전으로 바꾸기
            </button>
          )}
        </div>
      )}
      {tooLong && <p className="error">글이 너무 길어 쓰는 중 상태를 저장하지 못했어요 (2MB)</p>}
      {editor && editable && <EditorToolbar editor={editor} />}
      <EditorContent editor={editor} className="collab-editor" />
      {editor && suggestion && onCloseSuggestion && link !== 'connecting' && (
        <section className="panel stack" aria-label="AI 제안 목록">
          <div className="row">
            <b>AI 제안 {suggestions.length}</b>
            {suggestions.length > 1 &&
              suggestions.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  className="chip"
                  aria-pressed={s.id === suggestion.id}
                  onClick={() => setPickedSuggestion(s.id)}
                >
                  {i + 1}
                </button>
              ))}
          </div>
          <SuggestionPane
            key={suggestion.id}
            editor={editor}
            suggestion={suggestion}
            editable={editable}
            busy={busy}
            onClose={(accepted, dropped) => onCloseSuggestion(suggestion, accepted, dropped)}
          />
        </section>
      )}
      {editable && (
        <div className="field">
          <label htmlFor={`${id}-note`}>바꾼 것</label>
          <input
            id={`${id}-note`}
            className="input"
            value={note}
            maxLength={NOTE_MAX}
            placeholder="예: 첫 문단을 줄임"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        {editable && (
          <button type="button" className="cta" disabled={busy || editor?.isEmpty} onClick={save}>
            {busy ? '저장 중' : '버전 저장'}
          </button>
        )}
        <button type="button" className="ghost" onClick={onClose}>
          닫기
        </button>
      </div>
      <small className="note">
        쓰는 중인 글은 자동으로 남고, 버전 저장을 눌러야 새 버전이 돼요. 되돌리기는 Ctrl+Z (내가 쓴
        것만)
      </small>
    </section>
  );
}
