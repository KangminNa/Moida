'use client';

import { useState } from 'react';
import { STOP_LABELS, TIER_ORDER } from '../../_task/labels';
import { useEngines } from '../../_task/live';
import type { Chat } from '../../_task/types';

// 대화 머리 ⋯ 메뉴의 실행 설정 (2026-11-15 B, 작업 화면 다시 그리기 2026-12-18에 줄였다).
// 등급 · 모델 목록 · 생각은 입력 칸(ChatPicks)으로 옮겼고, 여기는 모델 목록이 없는 엔진의 모델 이름 적기와
// 멈춤 기준(L3: 에이전트의 판단에서 어디까지 멈춰 고를지, 되돌리기 어려운 판단은 늘 멈춘다)만 남는다
export function ChatRuntimeForm({
  tool,
  chat: { model, effort, stopMode },
  busy,
  onSubmit,
}: {
  tool: string;
  chat: Pick<Chat, 'model' | 'effort' | 'stopMode'>;
  busy: boolean;
  onSubmit: (body: { model: string | null; effort: string | null; stop_mode?: string }) => void;
}) {
  const tier = TIER_ORDER.includes(model ?? '');
  const [typed, setTyped] = useState(tier ? '' : (model ?? ''));
  const engine = useEngines().find((e) => e.name === tool);

  return (
    <fieldset className="chat-runtime" aria-label="이 대화의 실행 설정">
      {!engine?.models && (
        <input
          className="input small"
          aria-label="모델 이름"
          placeholder="모델 이름: 기본"
          value={typed}
          disabled={busy}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() =>
            typed.trim() !== (tier ? '' : (model ?? '')) &&
            onSubmit({ model: typed.trim() || null, effort })
          }
        />
      )}
      <select
        className="input small"
        aria-label="멈춤 기준"
        title="되돌리기 어려운 판단은 늘 멈춰요"
        value={stopMode}
        disabled={busy}
        onChange={(e) => onSubmit({ model, effort, stop_mode: e.target.value })}
      >
        {Object.entries(STOP_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </fieldset>
  );
}
