'use client';

import { useTeam } from '../../_account/team';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { ChatSummary } from '../../_task/types';
import { WorkDot } from './WorkRow';
import { kidState, mergeLabel, unmerged } from './work-rail';

/** 앱이 폴더를 치워 볼 것이 없는 사본 */
const GONE = ['merged', 'none', 'closing', 'passed'];

// 오른쪽 칸의 나눈 일 (O4a 2026-12-23, docs/허브.md 5s): 누르면 그 사본에서 바뀐 것을 보고, 합치지 못한 것은 다시 합친다.
// 다 합친 사본은 앱이 치워서 볼 것이 없다 (바뀐 것은 세션의 변경에 있다)
export function WorkParts({
  chat,
  mine,
  onShow,
}: {
  chat: ChatSummary;
  /** 내 세션인가: 남의 사본은 볼 수 없다 (O5a) */
  mine: boolean;
  onShow: (copy: string) => void;
}) {
  const { admin } = useTeam();
  const action = useAction();
  const working = chat.state === 'working';
  return (
    <>
      {chat.kids.map((k) => {
        const label = mergeLabel(k.merge);
        const copy = !mine || GONE.includes(k.merge ?? '') ? null : k.copy;
        return (
          <div key={k.id} className="work-part">
            <WorkDot state={kidState(k.status, k.merge)} />
            {copy ? (
              <button
                type="button"
                className="work-part-title clamp-1"
                title={k.branch ?? undefined}
                onClick={() => onShow(copy)}
              >
                {k.title}
              </button>
            ) : (
              <span className="work-part-title clamp-1" title={k.branch ?? undefined}>
                {k.title}
              </span>
            )}
            {label && <small data-bad={unmerged(k.merge) || undefined}>{label}</small>}
            {admin && mine && unmerged(k.merge) && (
              <button
                type="button"
                className="ghost small"
                disabled={working || action.busy !== null}
                title={working ? '이 세션의 일이 끝나면 합칠 수 있어요' : undefined}
                onClick={() =>
                  void action.run(k.id, () => api('POST', `/api/tasks/${k.id}/gather`), {
                    done: '다시 합쳐요',
                  })
                }
              >
                다시 합치기
              </button>
            )}
          </div>
        );
      })}
      {action.problem && <p className="error">{action.problem}</p>}
    </>
  );
}
