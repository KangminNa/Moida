'use client';

import { LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { unifiedMergeView } from '@codemirror/merge';
import {
  Compartment,
  EditorState,
  type Extension,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  lineNumbers,
  WidgetType,
} from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type CodeNote, placeOf, quoteOf } from './code-notes';
import { NoteForm } from './NoteForm';

/** 편집기의 영어 문구 (찾기 창 · 접힌 줄) */
const PHRASES = {
  'Go to line': '줄로 가기',
  go: '가기',
  Find: '찾기',
  Replace: '바꾸기',
  next: '다음',
  previous: '이전',
  all: '모두',
  'match case': '대소문자',
  'by word': '낱말',
  regexp: '정규식',
  replace: '바꾸기',
  'replace all': '모두 바꾸기',
  close: '닫기',
  '$ unchanged lines': '바뀌지 않은 $줄',
  '$ more lines': '$줄 더 보기',
  'Fold line': '접기',
  'Unfold line': '펴기',
  unfold: '펴기',
  'folded code': '접힌 코드',
};

type Spot = { line: number; to: number | null };

/** 줄 아래에 끼우는 칸 (메모 · 쓰는 칸). 안은 React가 그린다 */
class HostWidget extends WidgetType {
  constructor(private readonly host: HTMLElement) {
    super();
  }

  override eq(other: HostWidget): boolean {
    return other.host === this.host;
  }

  toDOM(): HTMLElement {
    return this.host;
  }

  override ignoreEvent(): boolean {
    return true;
  }

  // 같은 요소를 다시 쓰므로 치우지 않는다
  override destroy(): void {}
}

function newHost(): HTMLElement {
  const host = document.createElement('div');
  host.className = 'code-note-host';
  return host;
}

const setHosts = StateEffect.define<readonly { line: number; host: HTMLElement }[]>();
const hosts = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(now, tr) {
    let next = now.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setHosts)) continue;
      const doc = tr.state.doc;
      next = Decoration.set(
        effect.value.map(({ line, host }) =>
          Decoration.widget({ widget: new HostWidget(host), block: true, side: 1 }).range(
            doc.line(Math.min(Math.max(line, 1), doc.lines)).to,
          ),
        ),
        true,
      );
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function merge(before: string | null): Extension {
  if (before === null) return [];
  return unifiedMergeView({
    original: before,
    mergeControls: false,
    collapseUnchanged: { margin: 3, minSize: 6 },
  });
}

function writable(editable: boolean): Extension {
  return [EditorState.readOnly.of(!editable), EditorView.editable.of(editable)];
}

// 코드 하나를 보고 고치는 칸 (O3 2026-12-22, docs/허브.md 5o): CodeMirror 6. before를 주면 견줘 보기(한 칸에 위아래로).
// 줄 번호를 누르면 그 줄(고른 범위에 들면 그 범위)에 메모를 쓰는 칸이 열린다. 저장은 ⌘S.
// 무거워서 쓰는 화면이 next/dynamic으로 싣고, 언어는 파일 이름을 보고 그때 싣는다. 파일이 바뀌면 key로 새로 만든다
export function CodeEditor({
  path,
  text,
  before = null,
  editable,
  notes,
  onChange,
  onSave,
  onNote,
}: {
  path: string;
  text: string;
  before?: string | null;
  editable: boolean;
  notes: readonly CodeNote[];
  onChange: (text: string) => void;
  onSave: () => void;
  onNote: (note: CodeNote) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<EditorView | null>(null);
  const [slots] = useState(() => ({
    language: new Compartment(),
    merge: new Compartment(),
    writable: new Compartment(),
  }));
  const latest = useRef({ onChange, onSave });
  useEffect(() => {
    latest.current = { onChange, onSave };
  });
  /** 메모를 쓰는 중인 자리와 그 칸 */
  const [asking, setAsking] = useState<Spot | null>(null);
  const [askHost] = useState(newHost);
  const noteHosts = useRef(new Map<string, HTMLElement>());

  function hostOf(id: string): HTMLElement {
    const held = noteHosts.current.get(id) ?? newHost();
    noteHosts.current.set(id, held);
    return held;
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: 처음 한 번 만든다. 뒤의 바뀜은 아래 effect가 넣는다
  useEffect(() => {
    if (!box.current) return;
    const made = new EditorView({
      parent: box.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                latest.current.onSave();
                return true;
              },
            },
          ]),
          lineNumbers({
            domEventHandlers: {
              mousedown: (v, block) => {
                const { from, to } = v.state.selection.main;
                const line = v.state.doc.lineAt(block.from).number;
                const first = v.state.doc.lineAt(from).number;
                const last = v.state.doc.lineAt(to).number;
                const inside = first < last && first <= line && line <= last;
                setAsking(inside ? { line: first, to: last } : { line, to: null });
                return true;
              },
            },
          }),
          basicSetup,
          syntaxHighlighting(classHighlighter),
          EditorState.phrases.of(PHRASES),
          EditorView.contentAttributes.of({ 'aria-label': `${path} 코드` }),
          hosts,
          slots.language.of([]),
          slots.merge.of(merge(before)),
          slots.writable.of(writable(editable)),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.doc.toString());
          }),
        ],
      }),
    });
    setView(made);
    let gone = false;
    const name = path.split('/').at(-1) ?? path;
    void LanguageDescription.matchFilename(languages, name)
      ?.load()
      .then((found) => {
        if (!gone) made.dispatch({ effects: slots.language.reconfigure(found) });
      })
      .catch(() => {}); // 색 없이도 읽고 고칠 수 있다
    return () => {
      gone = true;
      made.destroy();
    };
  }, []);

  // 밖에서 바뀐 내용(다시 읽음 · 고친 것 버리기)을 넣는다. 스크롤과 커서는 그대로 둔다
  useEffect(() => {
    if (!view || view.state.doc.toString() === text) return;
    const head = Math.min(view.state.selection.main.head, text.length);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: head },
    });
  }, [view, text]);

  useEffect(() => {
    view?.dispatch({ effects: slots.merge.reconfigure(merge(before)) });
  }, [view, slots, before]);

  useEffect(() => {
    view?.dispatch({ effects: slots.writable.reconfigure(writable(editable)) });
  }, [view, slots, editable]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 글이 바뀔 때마다가 아니라 메모가 바뀔 때만 자리를 다시 잡는다 (치는 동안은 편집기가 따라 옮긴다)
  useEffect(() => {
    if (!view) return;
    const now = view.state.doc.toString();
    const at = notes.map((n) => ({ line: placeOf(now, n), host: hostOf(n.id) }));
    if (asking) at.push({ line: asking.to ?? asking.line, host: askHost });
    view.dispatch({ effects: setHosts.of(at) });
  }, [view, notes, asking]);

  /** 지금 커서 줄(고른 범위)에 메모: 줄 번호를 누르기 어려운 키보드 · 폰에서 */
  function askHere() {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const line = view.state.doc.lineAt(from).number;
    const last = view.state.doc.lineAt(to).number;
    setAsking({ line, to: last > line ? last : null });
  }

  function keep(body: string) {
    if (!view || !asking) return;
    const quote = quoteOf(view.state.doc.toString(), asking.line, asking.to);
    onNote({ id: crypto.randomUUID(), path, ...asking, quote, body });
    setAsking(null);
  }

  return (
    <>
      <div ref={box} className="code-editor" />
      <button type="button" className="ghost small code-note-here" onClick={askHere}>
        이 줄에 메모
      </button>
      {asking &&
        createPortal(
          <NoteForm
            key={`${asking.line}:${asking.to}`}
            where={asking.to ? `${asking.line}~${asking.to}줄` : `${asking.line}줄`}
            onSubmit={keep}
            onClose={() => {
              setAsking(null);
              view?.focus();
            }}
          />,
          askHost,
        )}
      {notes.map((n) =>
        createPortal(
          <div className="code-note">
            <p>{n.body}</p>
            <button
              type="button"
              className="ghost small"
              onClick={() => onNote({ ...n, body: '' })}
            >
              지우기
            </button>
          </div>,
          hostOf(n.id),
          n.id,
        ),
      )}
    </>
  );
}
