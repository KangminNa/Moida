'use client';

import { BriefPanel } from './BriefPanel';
import { KeysPanel } from './KeysPanel';
import { ROLE_LABELS, ROLES, ROOM_KIND_LABELS } from './labels';
import { PenpotLink } from './PenpotLink';
import { PublishPanel } from './PublishPanel';
import { RequestsPanel } from './RequestsPanel';
import { RoomBoard } from './RoomBoard';
import { TalkPanel } from './TalkPanel';
import type { Role, Room } from './types';

/** 권한이 그 이상인가 (view < comment < edit < request < talk) */
const atLeast = (role: Role, need: Role) => ROLES.indexOf(role) >= ROLES.indexOf(need);

// 회원의 작업 하나 (docs/작업장.md 12.8): 관리자 콘솔과 같은 판(RoomBoard)을 권한만큼.
// 편집 이상은 글 · 파일 · 새 버전과 댓글 끝내기, 댓글 이상은 댓글. 변경 신호는 받지 않는다 (쓴 뒤 · 새로 열 때 읽는다).
// 내가 쓴 댓글 끝내기는 서버가 받지만, 화면은 내 회원 id를 모르니 편집 이상에만 단추를 둔다
export function MemberRoomPanel({
  room,
  role,
  itemId,
  tab,
}: {
  room: Room;
  role: Role;
  itemId: string | null;
  /** 기억 탭(W3a, 보기만) · 요청 탭(W3b, 요청 권한 이상) · 대화 탭(W3c, 대화 권한) · AI 연결 탭(W3d, 편집 권한 이상) */
  tab: 'board' | 'brief' | 'requests' | 'publish' | 'talk' | 'ai';
}) {
  const here = `/w/${room.id}`;
  const edit = atLeast(role, 'edit');
  const ask = atLeast(role, 'request');
  const talk = atLeast(role, 'talk');
  const hidden =
    (tab === 'requests' && !ask) || (tab === 'talk' && !talk) || (tab === 'ai' && !edit);
  const shown = hidden ? 'board' : tab;
  return (
    <section className="stack" aria-label={room.name}>
      <header className="page-head">
        <div>
          <h1>
            {room.name} <span className="pill">{ROOM_KIND_LABELS[room.kind]}</span>
          </h1>
          <p>{[room.goal, `${ROLE_LABELS[role]} 권한`].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="row">
          {room.kind === 'design' && !room.archived && <PenpotLink roomId={room.id} />}
          {edit && (
            <a className="ghost" href={`/api/rooms/${room.id}/export`} download>
              내보내기 (zip)
            </a>
          )}
          <a className="ghost" href="/w">
            내 작업
          </a>
        </div>
      </header>
      <nav className="section-tabs" aria-label="작업 탭">
        <a
          className="section-tab"
          href={here}
          aria-current={shown === 'board' ? 'page' : undefined}
        >
          결과물
        </a>
        <a
          className="section-tab"
          href={`${here}?tab=brief`}
          aria-current={shown === 'brief' ? 'page' : undefined}
        >
          기억
        </a>
        {ask && (
          <a
            className="section-tab"
            href={`${here}?tab=requests`}
            aria-current={shown === 'requests' ? 'page' : undefined}
          >
            요청
          </a>
        )}
        <a
          className="section-tab"
          href={`${here}?tab=publish`}
          aria-current={shown === 'publish' ? 'page' : undefined}
        >
          발행
        </a>
        {talk && (
          <a
            className="section-tab"
            href={`${here}?tab=talk`}
            aria-current={shown === 'talk' ? 'page' : undefined}
          >
            대화
          </a>
        )}
        {edit && (
          <a
            className="section-tab"
            href={`${here}?tab=ai`}
            aria-current={shown === 'ai' ? 'page' : undefined}
          >
            AI 연결
          </a>
        )}
      </nav>
      {shown === 'brief' ? (
        <BriefPanel roomId={room.id} live={false} />
      ) : shown === 'ai' ? (
        <KeysPanel roomId={room.id} open={!room.archived} />
      ) : shown === 'talk' ? (
        <TalkPanel roomId={room.id} open={!room.archived} />
      ) : shown === 'publish' ? (
        <PublishPanel roomId={room.id} live={false} canPlan={edit && !room.archived} />
      ) : shown === 'requests' ? (
        <RequestsPanel roomId={room.id} live={false} canAsk={!room.archived} />
      ) : (
        <RoomBoard
          room={room}
          itemId={itemId}
          hrefOf={(item) => (item ? `${here}?item=${item}` : here)}
          may={{
            write: edit,
            comment: atLeast(role, 'comment'),
            resolve: () => edit,
            live: false,
            who: '회원',
          }}
        />
      )}
    </section>
  );
}
