'use client';

import Link from 'next/link';
import { useState } from 'react';
import { NEWS_KINDS, tokens, when } from '../../_task/labels';
import { MarkdownText } from '../../_task/MarkdownText';
import type { ChatNews, ChatTurn, ChatTurnUsage } from '../../_task/types';
import type { TurnGroup } from './review-rounds';

/** 시작하지 못하고 기다리는 까닭 */
const NO_RUNNER = {
  server: '서버 러너가 연결되지 않았어요 · 연결되면 바로 시작해요',
  computer: '컴퓨터의 Moida 앱이 꺼져 있어요 · 앱을 켜면 바로 시작해요',
};
/** 일하는 중인 회차의 상태 */
const OPEN = ['queued', 'running', 'waiting'];

// 대화 회차의 조각들 (ChatTurns에서 나눴다, 2026-12-08): 검토 루프 한 줄 · 상태 · 과정 · 답
/** 검토 루프 한 줄: Moda가 스스로 몇 번 고쳤는지. 펼치면 회차마다의 까닭 (사람에게 묻지 않았다) */
export function Rounds({ group: g, loop }: { group: TurnGroup; loop: boolean }) {
  if (g.rounds.length === 0) return null;
  const n = g.rounds.length;
  return (
    <details className="chat-process">
      <summary>
        {loop ? `검토 루프 · ${n}번째 고치는 중` : `검토 루프 · Moda가 ${n}번 고쳤어요`}
      </summary>
      <ol>
        {g.rounds.map((t) => (
          <li key={t.taskId}>
            <small>{when(t.createdAt)}</small>
            <span>{t.note ?? fixLine(t.message)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * 답 칸의 상태 한 줄 (F2, 2026-11-21 "대화에는 AI 하나"): 회차가 도는 동안 대표가 지금 하는 일을 접지 않고 보인다.
 * 가장 새 진행 소식(대표 · 에이전트가 post_update progress로 남긴 "웹 둘러보는 중 · 네이버 지도"), 없으면 회차의 마지막 기록,
 * 그것도 없으면 상태로 정한 말. 에이전트의 이름은 보이지 않는다 (과정을 펼치면 보인다)
 */
export function Status({
  turn: t,
  news,
  doing = null,
}: {
  turn: ChatTurn;
  news: readonly ChatNews[];
  /** 실시간 보기의 지금 하는 일 (2026-12-10): 있으면 소식보다 먼저 */
  doing?: string | null;
}) {
  if (!OPEN.includes(t.status)) return null;
  const latest = doing || (news.filter((n) => n.kind === 'progress').at(-1)?.text ?? null);
  const line =
    t.status === 'queued'
      ? '차례 기다리는 중'
      : t.status === 'waiting' && t.approvalIds.length > 0
        ? '승인 기다리는 중'
        : t.heldApprovals.length > 0
          ? '검토 중 · 끝나면 승인 카드로'
          : (latest ??
            t.progress ??
            (t.openSubtasks > 0 ? `에이전트 ${t.openSubtasks}명이 일하는 중` : '생각하는 중'));
  return (
    <p className="chat-status">
      <span className="dot run" aria-hidden="true" />
      {line}
    </p>
  );
}

/**
 * 회차의 과정: 접어 둔다. 돌면 "일하는 중", 끝나면 "과정". 펼치면 에이전트가 남긴 소식과 작업.
 * 이 회차가 쓴 토큰(O-1)은 머리에 합계, 펼치면 에이전트별 (일하는 동안 늘어난다)
 */
export function Process({
  turn: t,
  items,
  usage,
  chatId,
}: {
  turn: ChatTurn;
  items: readonly ChatNews[];
  usage: ChatTurnUsage | null;
  chatId: string;
}) {
  const open = OPEN.includes(t.status);
  if (!open && items.length === 0 && usage === null) return null;
  // 지금 하는 일 한 줄은 답 칸의 상태 줄(Status)이 보인다 (F2, 2026-11-21: 대화에는 AI 하나)
  return (
    <details className="chat-process">
      <summary>
        {open ? '일하는 중' : '과정'}
        {items.length > 0 ? ` · 소식 ${items.length}개` : ''}
        {usage ? ` · ${tokens(usage.tokens)} 토큰` : ''}
      </summary>
      {usage && (
        <p className="chat-event">
          {usage.agents.map((a) => `${a.name ?? '배정'} ${tokens(a.tokens)}`).join(' · ')}
        </p>
      )}
      <ol>
        {items.map((n) => (
          <li key={n.n}>
            <small>
              {NEWS_KINDS[n.kind] ?? n.kind}
              {n.agent ? ` · ${n.agent}` : ''} · {when(n.createdAt)}
            </small>
            <span>{n.text}</span>
          </li>
        ))}
      </ol>
      <p className="note">
        <Link href={`/admin/tasks/${t.taskId}`}>작업 보기</Link>
        {/* 회차 하나를 HTML 파일로 (2026-11-23). 대화 안에서 보이게 바꾼 뒤(2026-11-27) 내려받기만 과정에 남긴다 */}
        {t.reply && (
          <>
            {' · '}
            <a href={`/admin/chats/${chatId}/report/file?turn=${t.turn}`}>HTML 파일로 내려받기</a>
          </>
        )}
      </p>
    </details>
  );
}

/** 서버가 연 회차의 한 줄 (O-3 전 회차는 note가 없어 지시문 틀의 첫 줄에서 머리 표시를 뗀다) */
export function fixLine(message: string): string {
  return (message.trim().split('\n')[0] ?? '').replace(/^#+\s*/, '');
}

/** 답: 끝났으면 글, 아니면 지금 상태 한 줄. fold: 결과물을 내는 회차라 긴 답은 세 줄까지 접는다 (O-3) */
export function Reply({ turn: t, fold }: { turn: ChatTurn; fold: boolean }) {
  if (t.status === 'done')
    // 승인한 일을 서버가 실행해 끝난 회차에는 글 답이 없다
    return t.reply?.trim() ? <Answer text={t.reply} fold={fold} /> : <p className="note">완료</p>;
  if (t.status === 'failed') return <p className="error">{t.error ?? '실패'}</p>;
  if (t.status === 'cancelled') return <p className="note">{t.error ?? '멈춤'}</p>;
  // 후보에게 맡긴 회차는 카드(ChatRivals)가 보인다
  if (t.waitReason === 'pick') return null;
  const doing =
    t.status === 'queued'
      ? t.noRunner
        ? NO_RUNNER[t.noRunner]
        : '곧 시작해요'
      : t.waitReason === 'approval'
        ? '승인을 기다려요 · 아래 결과 카드에서 정하면 이어서 해요'
        : '일하는 중…';
  return <p className="note">{doing}</p>;
}

/** 결과물 중심 (O-3): 결과는 카드에 있으니 긴 답은 접고 펼칠 수 있게 (서버는 자르지 않는다) */
function Answer({ text, fold }: { text: string; fold: boolean }) {
  const [open, setOpen] = useState(false);
  const long = text.trim().split('\n').length > 3 || text.length > 240;
  if (!fold || !long || open) return <MarkdownText text={text} />;
  return (
    <>
      <div className="answer-fold">
        <MarkdownText text={text} />
      </div>
      <div className="row">
        <button type="button" className="ghost small" onClick={() => setOpen(true)}>
          펼치기
        </button>
      </div>
    </>
  );
}
