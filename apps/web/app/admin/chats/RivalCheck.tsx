'use client';

import { useState } from 'react';
import { useCopyCheck, useHubCopy } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { CheckCommandPanel } from './CheckCommandPanel';
import { checkWords } from './check-words';

// 후보의 테스트 결과 (O4c 2026-12-23, docs/허브.md 5u): 그 컴퓨터의 앱이 사본에서 직접 돌린 것. 돌리지 않았으면 후보가 알린 말
export function RivalCheck({
  id,
  hubId,
  said,
}: {
  id: string;
  hubId: string;
  /** 후보가 답에 적은 테스트 줄 */
  said: string | null;
}) {
  const [open, setOpen] = useState(false);
  const { data, error } = useCopyCheck(id, hubId);
  if (error) return <>{error}</>;
  if (!data) return <>읽는 중…</>;
  const words = checkWords(data);
  if (!words) return <SaidTests said={said} />;
  const tail = data.last?.tail ?? '';
  return (
    <>
      <span className="check-state" data-state={words.state}>
        {words.line}
      </span>
      {words.notes.map((n) => (
        <small key={n}>{n}</small>
      ))}
      {tail && (
        <button
          type="button"
          className="ghost small check-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? '출력 접기' : '출력 보기'}
        </button>
      )}
      {open && tail && (
        // 가로로 넘치는 줄을 키보드로도 밀 수 있게
        // biome-ignore lint/a11y/noNoninteractiveTabindex: 스크롤되는 칸
        <pre className="check-tail" tabIndex={0}>
          {tail}
        </pre>
      )}
    </>
  );
}

/** 앱이 돌리지 않았을 때 */
export function SaidTests({ said }: { said: string | null }) {
  if (!said) return <>알리지 않음</>;
  return (
    <>
      {said} <small>후보가 알림</small>
    </>
  );
}

/** 견주는 카드 위: 명령을 고치고 모두 다시 돌린다. 후보가 다 끝나고 고르기 전에만 */
export function RivalCheckBar({
  chatId,
  turn,
  hubId,
  copy,
}: {
  chatId: string;
  turn: number;
  hubId: string;
  /** 후보 하나의 사본: 여기서 원본 폴더를 안다 */
  copy: string;
}) {
  const action = useAction();
  const at = useHubCopy(copy, hubId).data;
  if (!at) return null;
  return (
    <div className="check-bar">
      <CheckCommandPanel place={{ hubId, dir: at.source, projectId: null }} />
      <button
        type="button"
        className="ghost small"
        disabled={action.busy !== null}
        onClick={() =>
          void action.run('check', () => api('POST', `/api/chats/${chatId}/rivals/${turn}/check`), {
            done: '테스트를 다시 돌려요',
          })
        }
      >
        테스트 모두 다시 돌리기
      </button>
      {action.problem && <p className="error">{action.problem}</p>}
    </div>
  );
}
