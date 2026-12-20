'use client';

import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { ChatDetail } from '../../_task/types';
import { useNotify } from '../../_ui/notify';
import type { ChatMessageBody } from './ChatForm';
import { pickComputer, readSlash } from './work-slash';

const STALE = '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요';

// 작업 화면의 빗금 명령을 한다 (C2 2026-12-18). 세션의 입력 칸이 보내기 직전에 부른다 (ChatThreadPanel의 prepare):
// 명령이면 하고 null(보내지 않음), 아니면 그대로 보낸다. 대화의 version은 누르는 그때 읽는다 (낡은 값으로 고치지 않게)
export function useWorkCommands({
  hubs,
  onNew,
  reload,
}: {
  hubs: readonly Hub[];
  /** /new: 글이 있으면 그 글로 새 세션, 없으면 새 세션 칸. 새 세션은 지금 세션의 컴퓨터에서 */
  onNew: (text: string, target: string) => void;
  reload: () => unknown;
}) {
  const action = useAction();
  const notify = useNotify();

  async function detailOf(id: string): Promise<ChatDetail | null> {
    const reply = await api<ChatDetail>('GET', `/api/chats/${id}`);
    return reply.ok ? reply.data : null;
  }

  /** 세션 하나의 입력 칸에 붙이는 prepare */
  function prepareFor(id: string, target: string) {
    return async (body: ChatMessageBody): Promise<ChatMessageBody | null> => {
      const slash = readSlash(body.message);
      if (!slash) return body;
      if (slash.cmd === 'new') {
        onNew(slash.text, target);
        return null;
      }
      const d = await detailOf(id);
      if (!d) {
        notify('대화를 읽지 못했어요');
        return null;
      }
      const version = d.chat.version;
      if (slash.cmd === 'pc') {
        const to = pickComputer(slash.name, hubs);
        if (!to) {
          notify(
            slash.name
              ? `"${slash.name}" 컴퓨터를 하나로 고르지 못했어요`
              : '/pc 이름 (예: /pc 서버)',
          );
          return null;
        }
        await action.run('pc', () => api('PATCH', `/api/chats/${id}`, { version, target: to }), {
          done: to === 'server' ? '이 서버에서 해요' : '고른 컴퓨터에서 해요',
          reload,
          conflict: STALE,
        });
        return null;
      }
      if (slash.cmd === 'cd') {
        if (!d.chat.targetHubId) {
          notify('작업 폴더는 컴퓨터를 고른 세션에서만 써요 · /pc 이름');
          return null;
        }
        const name = slash.path?.split(/[\\/]/).filter(Boolean).pop();
        await action.run(
          'cd',
          () => api('PATCH', `/api/chats/${id}`, { version, workDir: slash.path }),
          { done: name ? `${name} 폴더에서 해요` : '폴더를 뺐어요', reload, conflict: STALE },
        );
        return null;
      }
      if (slash.cmd === 'model') {
        if (!slash.tier) {
          notify('/model fast · normal · best');
          return null;
        }
        const { effort } = d.chat;
        await action.run(
          'model',
          () => api('PATCH', `/api/chats/${id}`, { version, model: slash.tier, effort }),
          { done: `등급을 ${slash.tier}로 바꿨어요`, reload, conflict: STALE },
        );
        return null;
      }
      if (slash.cmd === 'stop') {
        if (!window.confirm('이 세션의 일을 멈출까요? 도는 일이 끝나고 이어지지 않아요'))
          return null;
        await action.run('stop', () => api('POST', `/api/chats/${id}/stop`, { version }), {
          done: '멈췄어요',
          reload,
          conflict: STALE,
        });
        return null;
      }
      const path = d.pausedAt ? 'resume' : 'pause';
      await action.run(path, () => api('POST', `/api/chats/${id}/${path}`, { version }), {
        done: d.pausedAt ? '이어서 해요' : '잠깐 멈췄어요',
        reload,
        conflict: STALE,
      });
      return null;
    };
  }

  return { prepareFor, problem: action.problem };
}
