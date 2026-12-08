'use client';

import Link from 'next/link';
import { PullDiff } from '../../_task/PullDiff';
import type { ChatTurn } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { NewTabLink } from '../../_ui/NewTabLink';
import { ROOM_KIND_LABELS } from '../../_workshop/labels';

// 회차에 연 작업 카드 (2026-12-07): Moda 에이전트가 이 회차에서 연 작업을 답 아래에 한 줄씩 보인다.
// 프로젝트로 찾아 들어가지 않고 여기서 바로 그 작업으로 간다. 디자인은 Penpot 화면(Moda 칸 옆 편집기)에서 AI 사본을 열고(2026-12-08),
// 코드는 PR의 바뀐 코드를 그 자리에서 펼친다 (2026-12-07)
export function OpenedRooms({ rooms }: { rooms: ChatTurn['rooms'] }) {
  if (rooms.length === 0) return null;
  return (
    <ul className="chat-rooms">
      {rooms.map((r) => (
        <li key={r.id}>
          <Icon name="task" />
          <span className="chat-rooms-kind">
            {ROOM_KIND_LABELS[r.kind as keyof typeof ROOM_KIND_LABELS] ?? r.kind} 작업
          </span>
          <span className="chat-rooms-name">{r.name}</span>
          {r.state !== 'active' && <span className="chat-rooms-state">보관함</span>}
          {r.kind === 'design' && r.link && (
            <>
              <Link className="ghost small" href={`/admin/design?room=${r.id}&copy=1`}>
                Penpot에서 보기
              </Link>
              <NewTabLink className="ghost small" href={r.link}>
                새 탭 ↗
              </NewTabLink>
            </>
          )}
          <Link className="ghost small" href={`/admin/rooms/${r.id}`}>
            보기
          </Link>
          {r.kind === 'code' && r.link && <PullDiff url={r.link} />}
        </li>
      ))}
    </ul>
  );
}
