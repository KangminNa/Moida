import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { serverFetch } from '../../_lib/server-api';
import { ROLE_LABELS, ROOM_KIND_LABELS } from '../../_workshop/labels';
import type { MemberRoomList } from '../../_workshop/types';
import { joinPath, WorkFrame } from '../../_workshop/WorkFrame';

// 내가 참여한 작업들 (docs/작업장.md 12.8): 작업의 참여나 프로젝트의 참여로. 로그인하지 않았으면 가입 · 로그인으로
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '내 작업', robots: { index: false } };

export default async function WorkRoomsPage() {
  const reply = await serverFetch<MemberRoomList>('/api/w/rooms');
  if (reply.status === 401) redirect(joinPath('/w'));
  return (
    <WorkFrame>
      <section className="stack" aria-label="내 작업">
        <h1>내 작업</h1>
        {reply.status !== 200 || !reply.data ? (
          <p className="error">작업을 읽지 못했어요. 잠시 뒤 다시 열어 주세요</p>
        ) : reply.data.items.length === 0 ? (
          <p className="rows-empty">참여한 작업 없음. 받은 초대 메일의 링크로 들어와요</p>
        ) : (
          <ul className="list">
            {reply.data.items.map(({ room, role }) => (
              <li key={room.id} className="list-cell">
                <a className="item" href={`/w/${room.id}`}>
                  <div className="item-main">
                    <b>
                      {room.name} <span className="pill">{ROOM_KIND_LABELS[room.kind]}</span>
                    </b>
                    <small>
                      {[room.goal, `${ROLE_LABELS[role]} 권한`].filter(Boolean).join(' · ')}
                    </small>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </WorkFrame>
  );
}
