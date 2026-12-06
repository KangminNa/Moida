'use client';

import Link from 'next/link';
import { when } from '../../../_task/labels';
import {
  ITEM_KIND_LABELS,
  LINK_KIND_LABELS,
  LINK_STATE_LABELS,
  ROOM_KIND_LABELS,
} from '../../../_workshop/labels';
import type { RoomBoard } from '../../../_workshop/types';
import { ROOMS_HREF } from '../../menu';

type Output = RoomBoard['outputs'][number];

// 프로젝트의 결과물 한 줄 (G1, 2026-12-06, docs/작업장.md 19.6): 작업과 상관없이 최근 버전부터.
// 그림이 있으면(사진 · Penpot 썸네일 · 카드뉴스 첫 장) 그림, 코드 작업의 링크(PR · 미리 보기)는 새 탭으로.
// 누르면 그 작업 화면의 결과물로 간다 (버전 · 댓글 · Penpot 열기는 거기서)
export function ProjectOutputs({ outputs }: { outputs: readonly Output[] }) {
  return (
    <aside className="stack project-outputs" aria-label="결과물">
      <header className="row">
        <b>결과물</b>
        <small>{outputs.length}</small>
      </header>
      {outputs.length === 0 ? (
        <p className="rows-empty">아직 없음 · Moda에게 맡기면 여기에 쌓여요</p>
      ) : (
        <ul className="output-strip">
          {outputs.map((o) => (
            <OutputCard key={o.itemId} output={o} />
          ))}
        </ul>
      )}
    </aside>
  );
}

function OutputCard({ output: o }: { output: Output }) {
  const where = `${ROOM_KIND_LABELS[o.roomKind]} · ${o.roomName}`;
  return (
    <li className="output-card">
      <Link href={`${ROOMS_HREF}/${o.roomId}?item=${o.itemId}`}>
        {o.image && (
          // biome-ignore lint/performance/noImgElement: 서버가 주는 버전 파일 (같은 출처, 크기를 모른다)
          <img src={`/api/room-versions/${o.versionId}/file`} alt="" loading="lazy" />
        )}
        <b className="clamp-2">{o.title}</b>
        <small className="clamp-1">
          {[ITEM_KIND_LABELS[o.itemKind], `v${o.n}`, when(o.at)].join(' · ')}
        </small>
        <small className="clamp-1">{where}</small>
      </Link>
      {o.link && (
        <a className="chip" href={o.link.url} target="_blank" rel="noopener noreferrer">
          {[
            LINK_KIND_LABELS[o.link.kind] ?? o.link.kind,
            o.link.state ? (LINK_STATE_LABELS[o.link.state] ?? o.link.state) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </a>
      )}
    </li>
  );
}
