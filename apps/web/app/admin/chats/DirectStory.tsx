'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { SESSION_TOOL } from '../../_session/labels';
import type { SessionItem, SessionOutline } from '../../_session/types';
import { MarkdownText } from '../../_task/MarkdownText';
import { type StoryBlock, storyOf } from './direct-story';
import { MineBubble } from './MineBubble';
import { useStoryLines } from './use-direct';
import './direct.css';

/** 처음에 보이는 줄 수와 한 번에 더 보는 줄 수 */
const LINES = 120;
/** 잇달아 한 일은 뒤의 이만큼만 펴 둔다 */
const STEPS = 6;

// 터미널에서 나눈 대화 (허브.md 5p-7): 사람의 말 · 한 일 · 답. 비밀값을 가린 정리본 줄이라 원본의 전부는 아니다
export function DirectStory({
  session,
  turns,
  turn = null,
  me,
  onShown,
}: {
  session: SessionItem;
  turns: SessionOutline['turns'];
  /** 이 회차까지만 (이어서 한 대화). null이면 끝까지 */
  turn?: number | null;
  me: string;
  /** 처음 그려진 뒤 (맨 아래를 보고 있었으면 다시 내린다) */
  onShown?: () => void;
}) {
  const [count, setCount] = useState(LINES);
  const end = turns.find((t) => t.n === turn)?.to ?? session.lineCount;
  const lines = useStoryLines(session.id, end, count);
  const kept = useRef<typeof lines.data>(null);
  if (lines.data) kept.current = lines.data;
  const shown = lines.data ?? kept.current;
  const told = useRef(false);
  useLayoutEffect(() => {
    if (!shown || told.current) return;
    told.current = true;
    onShown?.();
  }, [shown, onShown]);

  if (!shown)
    return lines.error ? (
      <p className="error">{lines.error}</p>
    ) : (
      <p className="label-mono loading">대화를 불러오는 중…</p>
    );
  return (
    <div className="direct-story">
      {(shown[0]?.seq ?? 1) > 1 && (
        <button
          type="button"
          className="text-button direct-more"
          disabled={!lines.data}
          onClick={() => setCount(count + LINES)}
        >
          {lines.data ? '앞의 대화 더 보기' : '불러오는 중…'}
        </button>
      )}
      {storyOf(shown, session.cwd).map((b) => (
        <Block key={b.key} block={b} me={me} tool={SESSION_TOOL[session.tool] ?? session.tool} />
      ))}
    </div>
  );
}

function Block({ block, me, tool }: { block: StoryBlock; me: string; tool: string }) {
  if (block.kind === 'ask')
    return <MineBubble who={me} at={block.at ?? undefined} text={block.text} />;
  if (block.kind === 'steps') return <Steps rows={block.rows} />;
  return (
    <div className="bubble theirs">
      <span className="bubble-meta">{tool}</span>
      <MarkdownText text={block.text} />
    </div>
  );
}

function Steps({ rows }: { rows: readonly { seq: number; text: string }[] }) {
  const [all, setAll] = useState(false);
  const hidden = all ? 0 : Math.max(0, rows.length - STEPS);
  return (
    <ul className="direct-steps">
      {hidden > 0 && (
        <li>
          <button type="button" className="text-button" onClick={() => setAll(true)}>
            앞서 한 일 {hidden}개
          </button>
        </li>
      )}
      {rows.slice(hidden).map((r) => (
        <li key={r.seq}>{r.text}</li>
      ))}
    </ul>
  );
}
