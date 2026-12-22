'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { Chat } from '../../_task/types';
import { FolderPick } from './FolderPick';
import { folderName } from './work-rail';

/**
 * 작업 폴더 (L1 2026-12-20, docs/허브.md 5k): 컴퓨터를 고른 대화에서 그 컴퓨터의 폴더 하나를 고른다.
 * 그 컴퓨터의 Moda가 그 폴더에서 바로 일한다. 사본(O2)은 새 세션에서만 고르고, 여기서 폴더를 바꾸면 그 폴더의 원본에서 한다
 */
export function ChatFolderPick({
  chat,
  onChanged,
}: {
  chat: Pick<Chat, 'id' | 'version' | 'targetHubId' | 'workDir'>;
  onChanged: () => unknown;
}) {
  const acting = useAction();
  if (!chat.targetHubId) return null;
  const save = async (workDir: string | null) => {
    const reply = await acting.run(
      'folder',
      () => api('PATCH', `/api/chats/${chat.id}`, { version: chat.version, workDir }),
      {
        done: workDir ? `${folderName(workDir)} 폴더에서 해요` : '폴더를 뺐어요',
        reload: onChanged,
        conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요',
      },
    );
    return reply?.ok === true;
  };
  return (
    <FolderPick
      hubId={chat.targetHubId}
      value={chat.workDir}
      busy={acting.busy !== null}
      problem={acting.problem}
      onPick={save}
    />
  );
}
