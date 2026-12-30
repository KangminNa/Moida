'use client';

import { useTeam } from '../../_account/team';
import { usePageShots } from '../../_hub/live';
import type { SessionUses } from '../../_session/types';
import { ApprovalDetail } from '../../_task/ApprovalDetail';
import { actionLabel, DELIVER_LABELS, when } from '../../_task/labels';
import { useTodoCards } from '../../_task/live';
import type { ChatNews, ChatTurn, ChatTurnUsage, LiveTask, TodoCard } from '../../_task/types';
import { ChatDecisions, type Decision, decisionOf } from './ChatDecisions';
import { ChatLiveDraft } from './ChatLiveDraft';
import { ChatOutputs } from './ChatOutputs';
import { ChatPlan } from './ChatPlan';
import { RefChips } from './ChatRefs';
import { ChatRivals } from './ChatRivals';
import { ChatShots } from './ChatShots';
import { fixLine, Process, Reply, Rounds, Status } from './ChatTurnParts';
import { LinkCards } from './LinkCards';
import { MineBubble } from './MineBubble';
import { ModaHead } from './ModaHead';
import { groupRounds, looping } from './review-rounds';
import { sayStateOf } from './say-state';
import { TodoCards } from './TodoCards';

/** 서버가 연 회차의 머리 (t.pull) */
const PULL: Record<string, string> = {
  ci: 'CI',
  review: '리뷰',
  reply: '상대의 새 말',
  arrive: '새것',
  todo: '할 일 카드',
};

/**
 * 맡기 전의 주고받음 (첫 메시지 바로 아래): O-2 전 배정의 질문 · 맡음, 그리고 회차 작업이 없는 덧붙인 말(질문에 글로 한 답).
 * 회차가 남긴 질문(목표 확인, 2026-11-20)은 회차의 과정에 둔다 (질문 자체는 패널의 카드가 보인다)
 */
const BEFORE = ['question', 'routed'];
/** 회차의 과정 (접어 둔다): 에이전트가 남긴 소식. 덧붙인 말 · 짧은 답은 말풍선으로, 최종 답 · 실패는 답 자체라 뺀다 */
const PROCESS = [
  'progress',
  'decision',
  'assumption',
  'member_done',
  'member_failed',
  'review',
  'question',
];

const isBefore = (n: ChatNews, turns: readonly ChatTurn[]) =>
  (BEFORE.includes(n.kind) && !turns.some((t) => t.taskId === n.taskId)) ||
  (n.kind === 'appended' && n.taskId === null);

/** 카드를 보일 때: 만든 때나 마지막으로 덧붙은 때의 회차 아래에 한 번만 */
const touchedAt = (card: TodoCard) => card.notes.at(-1)?.at ?? card.createdAt;

// 대화의 주고받음 (2차 1-5, ChatGPT · Claude 같은 모양): 관리자의 말풍선(오른쪽)과 답(왼쪽).
// 맡기 전에는 첫 메시지(pending)와 질문 · 답, 맡은 뒤에는 회차마다 메시지 → 덧붙인 말 · 짧은 답 → 받을 것 · 과정(접힘) → 답.
// 에이전트가 무엇을 하는지는 과정을 펼쳐야 보인다. 결과 카드에 싣지 않는 승인(사이트 로그인 등)만 답 아래에 둔다.
// 결과물 중심 (O-3): 서버가 연 회차는 지시문 원문 대신 한 줄(note), 결과물을 내는 회차의 긴 답은 세 줄까지 접는다
export function ChatTurns({
  chatId,
  turns,
  usage,
  news,
  pending,
  pendingRefs,
  me,
  partner,
  deliver,
  busy,
  onCancel,
  changing,
  onChangeDecision,
  best = null,
  live = [],
  plan = null,
  onPlanChanged = () => undefined,
  onPart,
  onPick,
}: {
  /** 다른 세션을 연다 (할 일 카드에서 시작한 세션) */
  onPick?: (id: string) => void;
  /** 후보의 사본에서 바뀐 것 보기 (작업 화면, O4b) */
  onPart?: (copy: string) => void;
  /** 이 대화의 계획 · 본 구간 · 고치기 (C2 · C4a). 회차마다 그 사이의 것만 칩으로 */
  plan?: SessionUses | null;
  /** 계획 칩을 고친 뒤 다시 읽기 */
  onPlanChanged?: () => unknown;
  /** 실시간 보기 (2026-12-10): 마지막 회차에서 도는 일마다 쓰는 중인 답 · 생각 · 하는 일 */
  live?: readonly LiveTask[];
  /** 검토 루프가 고른 회차 (결과 카드의 gate.best). 마지막 묶음은 그 회차의 답을 보인다 */
  best?: number | null;
  /** 대화 id (회차의 결과 HTML 주소) */
  chatId: string;
  turns: readonly ChatTurn[];
  /** 회차마다 쓴 토큰 (O-1). 없는 회차는 아직 실행 기록이 없다 */
  usage: readonly ChatTurnUsage[];
  news: readonly ChatNews[];
  /** 맡기 전의 첫 메시지 (맡았으면 null) */
  pending: string | null;
  /** 맡기 전의 첫 메시지와 함께 넣은 참조 (맡으면 첫 회차로 옮겨 간다) */
  pendingRefs: ChatTurn['refs'];
  me: string;
  /** 맡은 에이전트 (맡기 전이면 null) */
  partner: string | null;
  /** 대화에 정한 받을 것 (관리자 · 레시피). 회차에 정한 값이 먼저다 (O-3) */
  deliver: string | null;
  /** 지금 취소하는 회차의 작업 id */
  busy: string | null;
  /** 없으면 취소하지 못한다 (팀원은 멈추기로, 남의 세션은 읽기만, O5a) */
  onCancel: ((taskId: string, version: number) => void) | null;
  /** 판단 바꾸기를 보내는 중 (L1) */
  changing: boolean;
  onChangeDecision: ((news: ChatNews, decision: Decision, change: string) => void) | null;
}) {
  // 후보 견주기 · 승인은 관리자만 읽는다 (O5a)
  const { admin } = useTeam();
  const before = news.filter((n) => isBefore(n, turns));
  const todos = useTodoCards(chatId);
  const shots = usePageShots(chatId);
  return (
    <ol className="chat-log" aria-label="대화 내용">
      {pending !== null && turns.length === 0 && (
        <li className="chat-turn">
          <MineBubble who={me} text={pending} />
          <RefChips refs={pendingRefs} />
          <Before items={before} me={me} />
        </li>
      )}
      {groupRounds(turns, best).map((g, i, groups) => {
        const t = g.head;
        const last = g.last;
        const loop = looping(g);
        const picking = last.waitReason === 'pick';
        const next = groups[i + 1]?.head.createdAt ?? null;
        const within = news.filter(
          (n) =>
            !isBefore(n, turns) &&
            n.createdAt >= t.createdAt &&
            (next === null || n.createdAt < next),
        );
        const want = t.deliver ?? deliver;
        // 실시간 보기는 지금 도는 마지막 묶음에만
        const now = i === groups.length - 1 && !last.finishedAt ? live : [];
        const doing = now.find((x) => x.taskId === last.taskId)?.doing ?? null;
        return (
          <li key={t.taskId} className="chat-turn">
            <MineBubble
              who={
                // 서버가 연 회차는 까닭 한 줄(note)이 말풍선에 있어 머리는 짧게 (O-3)
                t.fixBy === 'review'
                  ? '검토 반영'
                  : t.fixBy === 'setting'
                    ? '승인 뒤 이어서'
                    : t.fix
                      ? '검사'
                      : t.pull
                        ? (PULL[t.pull] ?? 'CI')
                        : t.fromDevice
                          ? '기기의 AI 도구'
                          : me
              }
              at={t.createdAt}
              text={t.fix || t.pull ? (t.note ?? fixLine(t.message)) : t.message}
            />
            <RefChips refs={t.refs} />
            <ChatPlan
              chatId={chatId}
              plan={plan}
              from={t.createdAt}
              until={next}
              onChanged={onPlanChanged}
            />
            {i === 0 && <Before items={before} me={me} />}
            {within
              .filter((n) => n.kind === 'appended' || n.kind === 'reply')
              .map((n) =>
                n.kind === 'appended' ? (
                  <MineBubble
                    key={n.n}
                    who={me}
                    at={n.createdAt}
                    text={n.text}
                    say={sayStateOf(n, within, last.finishedAt !== null)}
                  />
                ) : (
                  <div key={n.n} className="bubble theirs">
                    <span className="bubble-meta">
                      {n.agent ?? partner} · {when(n.createdAt)}
                    </span>
                    <p className="text">{n.text}</p>
                  </div>
                ),
              )}
            {want && (
              <p className="chat-event" title={t.deliverNote ?? undefined}>
                받을 것 · {DELIVER_LABELS[want] ?? want}
              </p>
            )}
            {/* 에이전트의 판단 (L1): 모양이 있는 판단은 접지 않고 보이고 바꿀 수 있다 */}
            <ChatDecisions items={within} busy={changing} onChange={onChangeDecision} />
            <Rounds group={g} loop={loop} />
            {/* 후보에게 맡긴 동안에는 아래 카드(ChatRivals)만 보인다 */}
            {!picking && (
              <Process
                turn={last}
                items={within.filter(
                  (n) => PROCESS.includes(n.kind) && !(n.kind === 'decision' && decisionOf(n.data)),
                )}
                usage={usage.find((u) => u.turn === last.turn) ?? null}
                chatId={chatId}
              />
            )}
            {!picking && (
              <div className="bubble theirs" aria-live={last.finishedAt ? undefined : 'polite'}>
                <ModaHead
                  turn={last}
                  mood={loop ? 'work' : undefined}
                  name={partner}
                  tail={last.finishedAt && !loop ? ` · ${when(last.finishedAt)}` : ''}
                />
                <Status turn={last} news={within} doing={doing} />
                {/* 루프가 도는 동안은 중간 결과를 보이지 않는다: 다 고친 마지막 결과만 (2026-12-08) */}
                {loop ? (
                  <>
                    <p className="note">검토하고 고치는 중 · 끝나면 마지막 결과만 보여요</p>
                    <ChatLiveDraft tasks={now} taskId={last.taskId} faint />
                  </>
                ) : (
                  <>
                    {now.length > 0 ? (
                      <ChatLiveDraft tasks={now} taskId={last.taskId} />
                    ) : (
                      <Reply
                        turn={last}
                        fold={(want !== null && want !== 'answer') || last.outputs.length > 0}
                      />
                    )}
                    <ChatOutputs outputs={last.outputs} />
                    {/* 링크 미리보기는 그림 · 파일 아래에 (답의 글 → 결과물 → 참고한 곳) */}
                    {/* 남이 쓴 글이 시작한 회차는 미리 열지 않는다: 읽은 내용을 주소에 실어 보낼 수 있다 */}
                    {last.status === 'done' &&
                      last.pull !== 'arrive' &&
                      last.pull !== 'reply' &&
                      last.reply?.trim() && <LinkCards text={last.reply} />}
                  </>
                )}
                {onCancel && (last.status === 'queued' || last.status === 'running') && (
                  <div className="row">
                    <button
                      type="button"
                      className="ghost small"
                      disabled={busy !== null}
                      onClick={() => onCancel(last.taskId, last.taskVersion)}
                    >
                      {busy === last.taskId ? '취소하는 중' : '이 답 취소'}
                    </button>
                  </div>
                )}
              </div>
            )}
            {!picking && (
              <ChatShots
                // 후보가 찍은 것은 그 후보의 카드에 보인다
                shots={(shots.data?.shots ?? []).filter((s) => s.rivalId === null)}
                from={t.createdAt}
                until={next}
              />
            )}
            <TodoCards
              cards={(todos.data?.cards ?? []).filter((c) =>
                c.startedChatId === chatId
                  ? i === 0
                  : touchedAt(c) >= t.createdAt && (next === null || touchedAt(c) < next),
              )}
              here={chatId}
              onPick={onPick}
              onChanged={todos.reload}
            />
            {last.rivals && admin && (
              <ChatRivals chatId={chatId} turn={last.turn} onPart={onPart} />
            )}
            {/* 결과 카드에 싣지 않는 승인(사이트 로그인 등)도 대표의 말로 한 묶음에 보인다 (F2, 2026-11-21: 대화에는 AI 하나. 2026-12-10 사람 일은 모아서) */}
            {admin && last.approvalIds.length > 0 && (
              <div className="bubble theirs">
                <ModaHead
                  mood="wait"
                  name={partner}
                  tail={` · 이것만 해 주세요 (${last.approvalIds.length})`}
                />
                {last.approvalIds.map((id) => (
                  <div key={id} className="chat-approval">
                    <ApprovalDetail id={id} />
                  </div>
                ))}
              </div>
            )}
            {/* 결과 카드를 기다리는 승인 (2026-12-13): 검토 루프가 끝나면 카드로 올라온다. 그 전에는 무엇인지만 */}
            {last.heldApprovals.length > 0 && (
              <p className="chat-status">
                <span className="dot" aria-hidden="true" />
                승인 {last.heldApprovals.length}개 대기 ·{' '}
                {last.heldApprovals.map((a) => actionLabel(a.action)).join(' · ')} · 검토가 끝나면
                카드로 올라와요
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** 맡기 전의 주고받음 (O-2 전 대화의 기록): 질문 · 글로 한 답 · 맡음 */
function Before({ items, me }: { items: readonly ChatNews[]; me: string }) {
  return items.map((n) =>
    n.kind === 'appended' ? (
      <MineBubble key={n.n} who={me} at={n.createdAt} text={n.text} />
    ) : n.kind === 'question' ? (
      <div key={n.n} className="bubble theirs">
        <span className="bubble-meta">질문 · {when(n.createdAt)}</span>
        <p className="text">{n.text}</p>
      </div>
    ) : (
      <p key={n.n} className="chat-event">
        맡음 · {n.agent}
        {n.text && n.text !== n.agent ? ` · ${n.text}` : ''}
      </p>
    ),
  );
}
