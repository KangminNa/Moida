'use client';

import type { Editor, JSONContent } from '@tiptap/react';
import { useEffect, useMemo, useState } from 'react';
import { when } from '../../_task/labels';
import { type BlockHunk, blockDiff } from '../block-diff';
import { BY_LABELS, engineLabel } from '../labels';
import type { Suggestion } from '../types';

/** 맨 위 블록 하나: md 글과 문서 안의 자리 (빈 문단은 빼고 센다) */
type Block = { readonly text: string; readonly from: number; readonly to: number };

/** 다시 견주기까지 기다리는 시간 (타자 칠 때마다 견주지 않게) */
const WAIT_MS = 300;

/** 한 블록의 md (편집기의 변환 그대로: 모양만 다른 같은 문단이 차이로 나오지 않게) */
const textOf = (editor: Editor, node: JSONContent): string =>
  (editor.markdown?.serialize({ type: 'doc', content: [node] }) ?? '').trim();

/** 지금 글의 블록들 */
function blocksOf(editor: Editor): Block[] {
  const out: Block[] = [];
  editor.state.doc.forEach((node, offset) => {
    const text = textOf(editor, node.toJSON() as JSONContent);
    if (text !== '' && text !== '&nbsp;')
      out.push({ text, from: offset, to: offset + node.nodeSize });
  });
  return out;
}

/** 제안 글의 블록들 (JSON과 md) */
function proposalOf(editor: Editor, body: string): { nodes: JSONContent[]; texts: string[] } {
  const nodes = (editor.markdown?.parse(body).content ?? []).filter(
    (n) => textOf(editor, n) !== '',
  );
  return { nodes, texts: nodes.map((n) => textOf(editor, n)) };
}

// AI 제안 하나 (docs/작업장.md 14.5, W3e-1): 지금 같이 쓰는 글과 제안을 문단마다 견주고, 받으면 그 문단만 문서에서 바꾼다
// (같이 쓰는 사람에게 바로 보이고, Ctrl+Z로 내가 받은 것만 되돌린다). 글이 바뀔 때마다 다시 견주니 받은 차이는 사라진다.
// 버린 차이는 이 화면에서만 기억하고, 닫을 때 받은 · 버린 수를 서버에 적는다 (남은 것은 버린 것으로)
export function SuggestionPane({
  editor,
  suggestion,
  editable,
  busy,
  onClose,
}: {
  editor: Editor;
  suggestion: Suggestion;
  editable: boolean;
  busy: boolean;
  onClose: (accepted: number, dropped: number) => void;
}) {
  const [blocks, setBlocks] = useState<Block[]>(() => blocksOf(editor));
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [accepted, setAccepted] = useState(0);
  const [stale, setStale] = useState(false);
  const proposal = useMemo(() => proposalOf(editor, suggestion.body ?? ''), [editor, suggestion]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setBlocks(blocksOf(editor)), WAIT_MS);
    };
    editor.on('update', update);
    return () => {
      clearTimeout(timer);
      editor.off('update', update);
    };
  }, [editor]);

  const all = blockDiff(
    blocks.map((b) => b.text),
    proposal.texts,
  );
  const hunks = all.filter((h) => !dropped.has(h.key));

  /** 차이들을 문서에 넣는다: 지금 글로 다시 견줘 같은 열쇠만, 뒤에서부터 (앞 자리가 밀리지 않게) */
  function take(keys: readonly string[]) {
    const fresh = blocksOf(editor);
    const now = blockDiff(
      fresh.map((b) => b.text),
      proposal.texts,
    ).filter((h) => keys.includes(h.key));
    setStale(now.length < keys.length);
    let chain = editor.chain();
    for (const h of [...now].reverse()) chain = apply(chain, h, fresh);
    chain.run();
    setBlocks(blocksOf(editor));
    setAccepted((n) => n + now.length);
  }

  function apply(chain: ReturnType<Editor['chain']>, h: BlockHunk, fresh: Block[]) {
    const nodes = proposal.nodes.slice(h.afterStart, h.afterEnd);
    const from = fresh[h.start]?.from ?? editor.state.doc.content.size;
    const to = h.end > h.start ? (fresh[h.end - 1]?.to ?? from) : from;
    return nodes.length === 0
      ? chain.deleteRange({ from, to })
      : chain.insertContentAt({ from, to }, nodes);
  }

  const before = (h: BlockHunk) => blocks.slice(h.start, h.end).map((b) => b.text);
  const after = (h: BlockHunk) => proposal.texts.slice(h.afterStart, h.afterEnd);
  const by =
    suggestion.engine !== null
      ? `${BY_LABELS[suggestion.byKind]}의 ${engineLabel(suggestion.engine)}`
      : BY_LABELS[suggestion.byKind];

  return (
    <section className="stack" aria-label="AI 제안">
      <small className="note">
        {by}
        {suggestion.reviewId ? ' · 검토' : ''} · {when(suggestion.createdAt)} · v{suggestion.baseN}
        에서
        {suggestion.note ? ` · ${suggestion.note}` : ''}
      </small>
      {stale && <p className="note">이미 바뀐 문단은 건너뛰었어요</p>}
      {hunks.length === 0 ? (
        <p className="rows-empty">남은 차이 없음</p>
      ) : (
        <ul className="list">
          {hunks.map((h) => (
            <li key={h.key} className="list-cell stack">
              {h.end > h.start && <del className="pre-wrap">{before(h).join('\n\n')}</del>}
              {h.afterEnd > h.afterStart && <ins className="pre-wrap">{after(h).join('\n\n')}</ins>}
              {editable && (
                <div className="row">
                  <button type="button" className="ghost" onClick={() => take([h.key])}>
                    받기
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setDropped((s) => new Set([...s, h.key]))}
                  >
                    버리기
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="row">
          {hunks.length > 1 && (
            <button type="button" className="ghost" onClick={() => take(hunks.map((h) => h.key))}>
              모두 받기
            </button>
          )}
          <button
            type="button"
            className={hunks.length === 0 ? 'cta small' : 'ghost'}
            disabled={busy}
            onClick={() => onClose(accepted, dropped.size + hunks.length)}
          >
            제안 닫기
          </button>
        </div>
      )}
    </section>
  );
}
