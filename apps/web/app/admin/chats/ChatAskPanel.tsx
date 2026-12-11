'use client';

import { useRouter } from 'next/navigation';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { Chat, ChatTurn, ProjectRun, WorkItem } from '../../_task/types';
import { CHATS_HREF } from '../menu';
import { ChatBriefForm } from './ChatBriefForm';
import { ChatDraftsForm } from './ChatDraftsForm';
import type { ChatMessageBody } from './ChatForm';
import { ChatProjectOffer } from './ChatProjectOffer';
import { ChatRunOffer } from './ChatRunOffer';

// 대표가 회차를 끝내며 관리자에게 고를 것을 낸 카드 (마지막 회차가 끝났을 때만, 고르면 다음 회차가 생겨 사라진다):
// 목표 확인 질문(2026-11-20, ask_brief) · 시안 고르기(P4, offer_drafts) · 프로젝트로 열기 · 끝까지 시작(2026-12-11). 답 · 고른 것은 다음 회차의 메시지다 (보내기는 대화 패널의 send).
// 시안은 일감이 있으면 먼저 그 일감에 고른 시안을 적는다(디자인 단계였으면 다음 단계로, POST api/work-items/:id/design)
export function ChatAskPanel({
  chat,
  turn,
  sending,
  send,
}: {
  /** 대화 머리: 프로젝트로 열기 카드는 프로젝트 없는 대화에만 (2026-12-09) */
  chat: Chat;
  turn: ChatTurn | undefined;
  sending: boolean;
  send: (body: ChatMessageBody) => Promise<boolean>;
}) {
  const picking = useAction();
  const router = useRouter();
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

  /** 프로젝트로 열고 "열었어요"를 다음 회차로 (POST api/chats/:id/project, 이미 열었으면 그대로) */
  async function openProject() {
    const opened = await picking.run('project', () =>
      api('POST', `/api/chats/${chat.id}/project`, { version: chat.version }),
    );
    if (opened?.ok) await send({ message: '프로젝트로 열었어요. 이어서 해 주세요' });
  }

  /** 끝까지 모드를 시작한다 (같은 회차의 카드는 몇 번 눌러도 하나) */
  async function startRun(offer: NonNullable<ChatTurn['runOffer']>) {
    if (!chat.projectId || !turn) return;
    const started = await picking.run('run', () =>
      api<ProjectRun>('POST', `/api/projects/${chat.projectId}/runs`, {
        requestId: `offer:${turn.taskId}`,
        goal: offer.summary,
        done: offer.done,
        budget: offer.budget,
      }),
    );
    // 끝까지 모드는 대화를 새로 연다: 그 대화로 간다 (이 대화에는 회차를 더하지 않는다)
    if (started?.ok) router.push(`${CHATS_HREF}/${started.data.chatId}`);
  }

  const drafts = turn.drafts;
  const runOffer = chat.projectId ? turn.runOffer : null;
  const offer = chat.projectId || chat.roomId ? null : turn.projectOffer;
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
      {offer && (
        <ChatProjectOffer
          key={turn.taskId}
          offer={offer}
          busy={sending || picking.busy !== null}
          onOpen={() => void openProject()}
          onStay={() => void send({ message: '프로젝트 없이 대화로 계속해 주세요' })}
        />
      )}
      {runOffer && (
        <ChatRunOffer
          key={turn.taskId}
          offer={runOffer}
          busy={sending || picking.busy !== null}
          onStart={() => void startRun(runOffer)}
          onStay={() => void send({ message: '끝까지 모드 없이 대화로 계속해 주세요' })}
        />
      )}
      {picking.problem && <p className="error">{picking.problem}</p>}
    </>
  );
}
