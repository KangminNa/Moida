'use client';

import { EFFORT_LABELS, TIER_LABELS, TIER_ORDER } from '../../_task/labels';
import { useEngines } from '../../_task/live';
import type { Chat } from '../../_task/types';

// 입력 칸 안의 모델 · 생각 고르기 (작업 화면 다시 그리기 2026-12-18): Claude Code · Codex처럼 고르는 곳을 쓰는 곳 옆에.
// 모델은 등급(빠름 · 보통 · 최고, 서버가 그 엔진의 모델로 바꾼다)과 엔진의 모델 목록을 한 칸에서 고른다. 비우면 에이전트의 설정.
// 목록이 없는 엔진의 모델 이름 적기와 멈춤 기준은 머리의 ⋯ 메뉴(ChatRuntimeForm)에 남는다
export function ChatPicks({
  tool,
  chat: { model, effort },
  busy,
  onSubmit,
}: {
  tool: string;
  chat: Pick<Chat, 'model' | 'effort'>;
  busy: boolean;
  onSubmit: (body: { model: string | null; effort: string | null }) => void;
}) {
  const engine = useEngines().find((e) => e.name === tool);
  const listed = engine?.models?.some((m) => m.value === model) ?? false;
  const own = model && !TIER_ORDER.includes(model) && !listed ? model : null;
  return (
    <>
      <select
        className="pick"
        aria-label="모델"
        title={TIER_ORDER.includes(model ?? '') ? engine?.tiers[model as 'fast'] : undefined}
        value={model ?? ''}
        disabled={busy}
        onChange={(e) => onSubmit({ model: e.target.value || null, effort })}
      >
        <option value="">모델 기본</option>
        {TIER_ORDER.map((t) => (
          <option key={t} value={t}>
            {TIER_LABELS[t]}
          </option>
        ))}
        {engine?.models?.map((m) => (
          <option key={m.value} value={m.value}>
            {m.label}
          </option>
        ))}
        {own && <option value={own}>{own}</option>}
      </select>
      {(engine?.efforts.length ?? 0) > 0 && (
        <select
          className="pick"
          aria-label="생각 강도"
          value={effort ?? ''}
          disabled={busy}
          onChange={(e) => onSubmit({ model, effort: e.target.value || null })}
        >
          <option value="">생각 기본</option>
          {engine?.efforts.map((e) => (
            <option key={e} value={e}>
              생각 {EFFORT_LABELS[e] ?? e}
            </option>
          ))}
        </select>
      )}
    </>
  );
}
