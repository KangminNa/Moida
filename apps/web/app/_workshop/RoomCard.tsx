import Link from 'next/link';
import { when } from '../_task/labels';
import './work.css';
import { ROOM_KIND_LABELS } from './labels';
import type { Room } from './types';

// 작업 카드 하나 (F안): 이름 · 종류 · 프로젝트와 바뀐 때 · 목표 두 줄. 콘솔 목록과 회원의 /w가 함께 쓴다
export function RoomCard({ room, href, sub }: { room: Room; href: string; sub: string | null }) {
  return (
    <li>
      <Link className="room-card" href={href}>
        <span className="room-card-top">
          <b>{room.name}</b>
          <span className="pill">{ROOM_KIND_LABELS[room.kind]}</span>
        </span>
        <small>{[sub, when(room.updatedAt)].filter(Boolean).join(' · ')}</small>
        {room.goal && <p>{room.goal}</p>}
      </Link>
    </li>
  );
}
