'use client';

import Link from 'next/link';
import { useTeam } from '../../_account/team';
import { useChatSessionUses } from '../../_session/live';
import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { WorkCopy } from './WorkCopy';
import { WorkParts } from './WorkParts';
import { WorkDot } from './WorkRow';
import { WORK_STATE, workState } from './work-rail';

/** 참고한 세션은 몇 개까지 보이나 */
const USED = 6;

// 오른쪽 칸의 위쪽 (O1 2026-12-22): 보고 있는 세션의 상태 · 기다리는 물음 · 나눈 일 · 참고한 지난 세션.
// 답은 가운데 대화의 카드에서 한다 (고르는 칸이 두 곳이면 어느 쪽이 보내졌는지 헷갈린다). 아래에는 그 컴퓨터(WorkComputer)
export function WorkInfo({
  chat,
  onAnswer,
  onPart,
}: {
  chat: ChatSummary;
  onAnswer: () => void;
  /** 나눈 일의 사본에서 바뀐 것 보기 (사본 id) */
  onPart: (copy: string) => void;
}) {
  const team = useTeam();
  const mine = team.mine(chat.ownerId);
  const state = workState(chat);
  const seen = useChatSessionUses(chat.id, `${chat.turns}:${chat.state}`);
  const used = new Map(
    (seen.data?.uses ?? []).filter((u) => u.via === 'read').map((u) => [u.sessionId, u.title]),
  );
  return (
    <>
      <section className="work-info">
        <h2>{chat.title}</h2>
        <p className="work-info-state">
          <WorkDot state={state} />
          {WORK_STATE[state]}
          {!mine && <span className="work-chip">{team.ownerOf(chat.ownerId)}</span>}
        </p>
        {mine && (state === 'ask' || state === 'review') && (
          <div className="work-askbox">
            <p>
              {state === 'ask'
                ? (chat.ask ??
                  (chat.state === 'asking' ? chat.last?.text : null) ??
                  '이어서 할 말을 기다려요')
                : '결과를 확인해 주세요'}
            </p>
            <button type="button" className="cta small fit" onClick={onAnswer}>
              {state === 'ask' ? '답하기' : '확인하기'}
            </button>
          </div>
        )}
      </section>
      {mine && <WorkCopy chat={chat} when={`${chat.turns}:${chat.state}`} />}
      {chat.kids.length > 0 && (
        <section className="work-info">
          <h3>나눈 일</h3>
          <WorkParts chat={chat} mine={mine} onShow={onPart} />
        </section>
      )}
      {used.size > 0 && (
        <section className="work-info">
          <h3>참고한 세션</h3>
          {[...used].slice(0, USED).map(([id, title]) => (
            <Link key={id} className="work-used" href={`/admin/sessions/${id}`}>
              <Icon name="chat" />
              <span className="clamp-1">{title || '이름 없는 세션'}</span>
            </Link>
          ))}
        </section>
      )}
    </>
  );
}
