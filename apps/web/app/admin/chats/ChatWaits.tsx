'use client';

import type { ComponentProps } from 'react';
import type { ChatDetail } from '../../_task/types';
import { ChatReplyWatches } from './ChatReplyWatches';
import { ChatShareAsks } from './ChatShareAsks';
import { WorkCopyWait } from './WorkCopy';

/** 입력 칸 위: 이 세션이 기다리는 것들 (답장 V5b · 다른 사람의 컴퓨터 허락 O5b · 사본 만들기 O2) */
export function ChatWaits({
  chat,
  ...asks
}: { chat: ChatDetail['chat'] } & Omit<ComponentProps<typeof ChatShareAsks>, 'chatId'>) {
  return (
    <>
      <ChatReplyWatches chatId={chat.id} />
      <ChatShareAsks chatId={chat.id} {...asks} />
      <WorkCopyWait chat={chat} />
    </>
  );
}
