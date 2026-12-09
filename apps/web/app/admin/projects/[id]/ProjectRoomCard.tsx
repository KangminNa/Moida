import Link from 'next/link';
import { when } from '../../../_task/labels';
import type { RoomActivity } from '../../../_task/types';
import { Icon } from '../../../_ui/Icon';
import type { BoardRoom, RoomBoard } from '../../../_workshop/types';
import { ROOM_CARD_KINDS, roomCardState } from './room-card-state';

/** 카드에 보이는 그림 수 */
const THUMBS = 3;

// 프로젝트 화면의 작업 카드 (2026-12-09): 종류 · 상태 · 이름, 미리 보기(그림 판 · PR · 영상), 아래 한 줄(지금 하는 일 · 마지막 버전).
// 누르면 그 작업의 자세히(?room=)
export function ProjectRoomCard({
  href,
  room,
  activity,
  outputs,
}: {
  href: string;
  room: BoardRoom;
  activity: RoomActivity | null;
  /** 이 작업의 결과물 (프로젝트 결과물 한 줄에서 이 작업 것만, 최근 것부터) */
  outputs: RoomBoard['outputs'];
}) {
  const state = roomCardState(room, activity);
  const images = outputs.filter((o) => o.image).slice(0, THUMBS);
  const link = outputs.find((o) => o.link)?.link ?? null;
  const foot =
    activity?.now?.text ??
    activity?.title ??
    (room.last ? `v${room.last.n} · ${when(room.last.at)}` : '아직 결과 없음');
  return (
    <Link className="room-card" href={href} scroll={false}>
      <header>
        <small>{ROOM_CARD_KINDS[room.kind] ?? room.kind}</small>
        <span className={`pill room-state is-${state.key}`}>{state.label}</span>
      </header>
      <b className="clamp-1">{room.name}</b>
      <div className="room-preview">
        {room.kind === 'video' && outputs.length > 0 ? (
          <span className="room-play" role="img" aria-label="영상">
            <Icon name="play" />
          </span>
        ) : link ? (
          <span className="room-pr">
            <Icon name="code" />
            <span className="clamp-1">{link.url.replace(/^https:\/\//, '')}</span>
            {link.state && <small>{link.state}</small>}
          </span>
        ) : images.length > 0 ? (
          images.map((o) => (
            // biome-ignore lint/performance/noImgElement: 서버가 주는 판 그림 (Next 이미지 최적화를 거치지 않는다)
            <img
              key={o.versionId}
              src={`/api/room-versions/${o.versionId}/file`}
              alt=""
              loading="lazy"
            />
          ))
        ) : (
          <span className="room-empty">미리 볼 것 없음</span>
        )}
      </div>
      <small className="room-foot clamp-1">{foot}</small>
    </Link>
  );
}
