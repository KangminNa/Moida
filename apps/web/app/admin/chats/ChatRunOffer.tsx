'use client';

import { criterionLabel } from '../../_task/run-labels';
import type { ChatTurn } from '../../_task/types';
import { ModaFace } from '../../_ui/ModaFace';

// "끝까지 할까요?" 카드 (2026-12-11 R3, MCP project_run_propose): 목표 · 끝 조건 · 예산과 끝까지 시작(주 동작) / 대화로 계속.
// 시작하면 서버가 이 프로젝트에 끝까지 모드를 열고, 회차마다 끝 조건을 직접 따진다 (패널이 POST api/projects/:id/runs)
export function ChatRunOffer({
  offer,
  busy,
  onStart,
  onStay,
}: {
  offer: NonNullable<ChatTurn['runOffer']>;
  busy: boolean;
  onStart: () => void;
  onStay: () => void;
}) {
  return (
    <section className="offer-card" aria-label="끝까지 모드">
      <header className="offer-head">
        <ModaFace size={28} />
        <b>끝까지 할까요?</b>
      </header>
      <p>{offer.summary}</p>
      <ul className="offer-lanes">
        {offer.done.map((c) => (
          <li key={criterionLabel(c)} className="pill">
            {criterionLabel(c)}
          </li>
        ))}
      </ul>
      <small>
        최대 {offer.budget.turns}회차 · {offer.budget.hours}시간. 끝 조건은 서버가 회차마다 따져요
      </small>
      <div className="row">
        <button type="button" className="cta" disabled={busy} onClick={onStart}>
          끝까지 시작
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onStay}>
          대화로 계속
        </button>
      </div>
    </section>
  );
}
