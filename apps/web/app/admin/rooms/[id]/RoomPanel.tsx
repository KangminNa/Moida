'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMe } from '../../../_account/live';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useProjects } from '../../../_task/live';
import { BriefPanel } from '../../../_workshop/BriefPanel';
import { ROOM_KIND_LABELS } from '../../../_workshop/labels';
import { useRoom } from '../../../_workshop/live';
import { PenpotLink } from '../../../_workshop/PenpotLink';
import { PublishPanel } from '../../../_workshop/PublishPanel';
import { RequestsPanel } from '../../../_workshop/RequestsPanel';
import { RoomBoard } from '../../../_workshop/RoomBoard';
import type { Room } from '../../../_workshop/types';
import { ROOMS_HREF } from '../../menu';
import { HandoffPanel } from './HandoffPanel';
import { type RoomChanges, RoomEditForm } from './RoomEditForm';
import { RoomPeople } from './RoomPeople';
import { RoomTemplates } from './RoomTemplates';

/** 관리자는 모두 한다 (보관한 작업의 쓰기는 화면 · 서버가 막는다) */
const OWNER_MAY = { write: true, comment: true, resolve: () => true, live: true };

const CONFLICT = '이미 바뀐 작업이에요. 최신 내용을 다시 읽었어요';

// 작업 하나 (docs/작업장.md 12.8): 머리(이름 · 종류 · 프로젝트 · 목표)와 탭들. 결과물 탭은 결과물 · 버전 · 댓글, 기억 탭은 작업 기억(14.1 W3a), 넘김 탭은 받은 것 · 넘긴 것 · 넘기기(18.4 H),
// 요청 탭은 회원의 요청 승인 · 반려(14.2 W3b), 템플릿 탭은 작업이 쓸 템플릿 세 개(15.1 W4a), 발행 탭은 구독 메일 발행 계획의 승인(15.3 W4c),
// 참여 탭은 초대 · 권한 · 빼기 · 참여 청함 승인 · 참여 링크. 보관한 작업은 읽기만 (되살릴 수 있다)
export function RoomPanel({
  id,
  tab,
  itemId,
}: {
  id: string;
  tab: 'board' | 'brief' | 'handoffs' | 'requests' | 'templates' | 'publish' | 'people';
  /** 연 결과물 (주소의 ?item=) */
  itemId: string | null;
}) {
  const router = useRouter();
  const detail = useRoom(id);
  const projects = useProjects();
  const me = useMe();
  const save = useAction();
  const [editing, setEditing] = useState(false);
  const d = detail.data;

  async function edit(room: Room, changes: RoomChanges): Promise<boolean> {
    const reply = await save.run(
      'save',
      () => api('PATCH', `/api/rooms/${id}`, { ...changes, version: room.version }),
      { done: '작업 저장', reload: detail.reload, conflict: CONFLICT },
    );
    if (reply?.ok) setEditing(false);
    return !!reply?.ok;
  }

  async function archive(room: Room, archived: boolean) {
    if (
      archived &&
      !window.confirm(
        `${room.name} 작업을 보관할까요? 참여한 사람에게 보이지 않고 읽기만 돼요. 다시 되살릴 수 있어요`,
      )
    )
      return;
    const reply = await save.run(
      'archive',
      () => api('PATCH', `/api/rooms/${id}`, { archived, version: room.version }),
      { done: archived ? '작업 보관' : '작업 되살림', reload: detail.reload, conflict: CONFLICT },
    );
    if (reply?.ok && archived) router.push(ROOMS_HREF);
  }

  if (!d)
    return detail.error ? (
      <p className="error">{detail.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const room = d.room;
  const project = projects.data?.items.find((p) => p.id === room.projectId) ?? null;
  const here = `${ROOMS_HREF}/${id}`;
  const waiting = d.grants.filter((g) => g.state === 'requested').length;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>
            {room.name} <span className="pill">{ROOM_KIND_LABELS[room.kind]}</span>{' '}
            {room.archived && <span className="pill">보관한 작업</span>}
          </h1>
          <p>{[project?.name, room.goal].filter(Boolean).join(' · ') || '목표 없음'}</p>
          {d.talk.budget !== null && (
            <small>
              회원 대화 이번 달 ${d.talk.spent.toFixed(2)} / ${d.talk.budget.toFixed(2)}
            </small>
          )}{' '}
          {d.review.on && (
            <small>
              검토 먼저 · 오늘 {d.review.today}/{d.review.daily}
            </small>
          )}
        </div>
        {!editing && (
          <div className="row">
            {!room.archived && (
              <>
                <a className="cta small" href={`/admin?room=${id}`}>
                  대화로 맡기기
                </a>
                {room.kind === 'design' && <PenpotLink roomId={id} />}
                <button type="button" className="ghost" onClick={() => setEditing(true)}>
                  편집
                </button>
              </>
            )}
            <a className="ghost" href={`/api/rooms/${id}/export`} download>
              내보내기 (zip)
            </a>
            <button
              type="button"
              className="ghost"
              disabled={save.busy !== null}
              onClick={() => archive(room, !room.archived)}
            >
              {room.archived ? '되살리기' : '보관'}
            </button>
          </div>
        )}
      </header>
      {editing && (
        <RoomEditForm
          key={room.version}
          room={room}
          talk={d.talk}
          review={d.review}
          retro={d.retro}
          projects={(projects.data?.items ?? []).filter(
            (p) => (p.archivedAt === null && p.kind !== 'app') || p.id === room.projectId,
          )}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={(changes) => edit(room, changes)}
          onClose={() => {
            save.clear();
            setEditing(false);
          }}
        />
      )}
      {!editing && save.problem && <p className="error">{save.problem}</p>}
      <nav className="section-tabs" aria-label="작업 탭">
        <a className="section-tab" href={here} aria-current={tab === 'board' ? 'page' : undefined}>
          결과물
        </a>
        <a
          className="section-tab"
          href={`${here}?tab=brief`}
          aria-current={tab === 'brief' ? 'page' : undefined}
        >
          기억
        </a>
        <a
          className="section-tab"
          href={`${here}?tab=handoffs`}
          aria-current={tab === 'handoffs' ? 'page' : undefined}
        >
          넘김
        </a>
        <a
          className="section-tab"
          href={`${here}?tab=requests`}
          aria-current={tab === 'requests' ? 'page' : undefined}
        >
          요청
        </a>
        <a
          className="section-tab"
          href={`${here}?tab=templates`}
          aria-current={tab === 'templates' ? 'page' : undefined}
        >
          템플릿
        </a>
        <a
          className="section-tab"
          href={`${here}?tab=publish`}
          aria-current={tab === 'publish' ? 'page' : undefined}
        >
          발행
        </a>
        <a
          className="section-tab"
          href={`${here}?tab=people`}
          aria-current={tab === 'people' ? 'page' : undefined}
        >
          참여 {waiting > 0 && <span className="pill">청함 {waiting}</span>}
        </a>
      </nav>
      {tab === 'people' ? (
        <RoomPeople detail={d} reload={detail.reload} />
      ) : tab === 'brief' ? (
        <BriefPanel roomId={id} live />
      ) : tab === 'handoffs' ? (
        <HandoffPanel room={room} />
      ) : tab === 'templates' ? (
        <RoomTemplates room={room} />
      ) : tab === 'publish' ? (
        <PublishPanel roomId={id} live canPlan={!room.archived} />
      ) : tab === 'requests' ? (
        <RequestsPanel roomId={id} live canAsk={false} />
      ) : (
        <RoomBoard
          room={room}
          itemId={itemId}
          hrefOf={(item) => (item ? `${here}?item=${item}` : here)}
          may={{ ...OWNER_MAY, who: me.data?.name ?? '관리자' }}
        />
      )}
    </>
  );
}
