'use client';

import type { ChatTurn } from '../../_task/types';
import { ModaFace } from '../../_ui/ModaFace';
import { ROOM_KIND_LABELS } from '../../_workshop/labels';
import type { Room } from '../../_workshop/types';

/** 제안 카드의 작업 한 줄이 기본으로 하는 일 (Moda가 note를 비웠을 때) */
const LANE_NOTES: Record<string, string> = {
  browser: '이 조사',
  design: 'Penpot 시안',
  code: 'GitHub PR',
  video: '소개 영상',
};

// "프로젝트로 열까요?" 카드 (2026-12-09, MCP project_offer): 왜 여는지 한 줄 · 이어질 작업 칩 · 프로젝트로 열기(주 동작) / 대화로 계속.
// 열면 이 대화에 프로젝트가 묶이고 "열었어요" 말이 다음 회차가 된다. 대화로 계속은 그 말만 보낸다 (패널이 한다)
export function ChatProjectOffer({
  offer,
  busy,
  onOpen,
  onStay,
}: {
  offer: NonNullable<ChatTurn['projectOffer']>;
  busy: boolean;
  onOpen: () => void;
  onStay: () => void;
}) {
  return (
    <section className="offer-card" aria-label="프로젝트로 열기">
      <header className="offer-head">
        <ModaFace size={28} />
        <b>프로젝트로 열까요?</b>
      </header>
      <p>{offer.summary}</p>
      <ul className="offer-lanes">
        {offer.lanes.map((l) => (
          <li key={l.kind} className="pill">
            {ROOM_KIND_LABELS[l.kind as Room['kind']] ?? l.kind} · {l.note || LANE_NOTES[l.kind]}
          </li>
        ))}
      </ul>
      <div className="row">
        <button type="button" className="cta" disabled={busy} onClick={onOpen}>
          프로젝트로 열기
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onStay}>
          대화로 계속
        </button>
      </div>
    </section>
  );
}
