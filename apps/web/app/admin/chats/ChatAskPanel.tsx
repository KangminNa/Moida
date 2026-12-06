'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { ChatTurn, WorkItem } from '../../_task/types';
import { ChatBriefForm } from './ChatBriefForm';
import { ChatDraftsForm } from './ChatDraftsForm';
import type { ChatMessageBody } from './ChatForm';

// 대표가 회차를 끝내며 관리자에게 고를 것을 낸 카드 (마지막 회차가 끝났을 때만, 고르면 다음 회차가 생겨 사라진다):
// 목표 확인 질문(2026-11-20, ask_brief) · 시안 고르기(P4, offer_drafts). 답 · 고른 것은 다음 회차의 메시지다 (보내기는 대화 패널의 send).
// 시안은 일감이 있으면 먼저 그 일감에 고른 시안을 적는다(디자인 단계였으면 다음 단계로, POST api/work-items/:id/design)
export function ChatAskPanel({
  turn,
  sending,
  send,
}: {
  turn: ChatTurn | undefined;
  sending: boolean;
  send: (body: ChatMessageBody) => Promise<boolean>;
}) {
  const picking = useAction();
  if (!turn || turn.status !== 'done') return null;

  async function pick(workItemId: string | null, outputId: string | null, message: string) {
    // Penpot 시안(G3)은 일감 없이 낸다: 고른 것이 다음 회차의 메시지일 뿐
    if (workItemId && outputId) {
      const picked = await picking.run('pick', async () => {
        const item = await api<WorkItem>('GET', `/api/work-items/${workItemId}`);
        if (!item.ok) return item;
        return api('POST', `/api/work-items/${workItemId}/design`, {
          version: item.data.version,
          outputId,
        });
      });
      if (!picked?.ok) return;
    }
    await send({ message });
  }

  const drafts = turn.drafts;
  return (
    <>
      {turn.brief && (
        <ChatBriefForm
          key={turn.taskId}
          brief={turn.brief}
          busy={sending}
          onAnswer={(message) => send({ message })}
        />
      )}
      {drafts && (
        <ChatDraftsForm
          key={turn.taskId}
          drafts={drafts}
          busy={sending || picking.busy !== null}
          onPick={(draft, message) => pick(drafts.workItemId, draft.outputId, message)}
        />
      )}
      {picking.problem && <p className="error">{picking.problem}</p>}
    </>
  );
}
