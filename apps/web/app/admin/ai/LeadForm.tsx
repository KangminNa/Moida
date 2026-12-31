'use client';

import { type FormEvent, useId, useState } from 'react';
import { useEngines } from '../../_task/live';
import type { Agent } from '../../_task/types';
import { SaveButton } from '../../_ui/SaveButton';
import { LimitField } from '../agents/LimitField';
import { ReviewerField } from '../agents/ReviewerField';
import { type Runtime, RuntimeFields, runtimeFor } from '../agents/RuntimeFields';

/** 빈 칸은 한도 없음. 맞지 않는 값이면 undefined (에이전트 폼과 같은 규칙) */
function limitOf(text: string, max = Number.MAX_SAFE_INTEGER): number | null | undefined {
  const value = text.trim();
  if (value === '') return null;
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit >= 1 && limit <= max ? limit : undefined;
}

/** 꼭 있어야 하는 정수 칸: 범위 안이면 그 수, 아니면 undefined (요청 예산) */
function rangeOf(text: string, min: number, max: number): number | undefined {
  const value = Number(text.trim());
  return text.trim() !== '' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined;
}

/** 대표의 고치기 본문 (PATCH /api/agents/:id). 서버가 받는 칸은 이것뿐이다 (AgentLead) */
export type LeadBody = Runtime & {
  /** 대표의 이름 (2026-11-24): 관리자가 대화에서 부르는 이름 */
  name: string;
  tool: string;
  monthlyLimit: number | null;
  fiveHourLimit: number | null;
  planStopPercent: number | null;
  reviewerId: string | null;
  /** 검토 회차 (2026-11-29, 1~5. 2026-12-08부터 처음 회차를 포함한 모두 도는 수. Moda도 바꾸고 알린다) */
  reviewRounds: number;
  /** 요청 하나의 예산 (2026-12-08): 분 · 토큰 · 실행 수. 넘으면 멈추고 가장 나은 회차로 정리한다 */
  turnMinutes: number;
  turnTokens: number;
  turnRuns: number;
  /** 자동 모드 (2026-12-14): Moda가 추천 MCP · 읽기만 하는 API 붙이기도 승인한다. 관리자만 바꾼다 */
  autoApprove: boolean;
};

// 대표의 설정 (O-2, 설정 › AI): 이름 · AI 도구 · 모델 · 생각 강도 · 한도 · 검토자. 역할 · 권한은 서버가 정한다 (검수 승인은 2026-12-05 S9에 앱과 함께 없앴다)
export function LeadForm({
  lead,
  agents,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  lead: Agent;
  /** 검토자로 고를 수 있는 에이전트 (목록의 에이전트, 대표는 없다) */
  agents: readonly Agent[];
  busy: boolean;
  /** 방금 저장이 끝났는지 (버튼이 잠깐 체크) */
  saved: boolean;
  problem: string | null;
  onSubmit: (body: LeadBody) => void;
}) {
  const id = useId();
  const engines = useEngines();
  const [name, setName] = useState(lead.name);
  const [tool, setTool] = useState<string>(lead.tool);
  const [runtime, setRuntime] = useState<Runtime>({ model: lead.model, effort: lead.effort });
  const [reviewerId, setReviewerId] = useState(lead.reviewerId ?? '');
  const [rounds, setRounds] = useState(lead.reviewRounds);
  const [limit, setLimit] = useState(lead.monthlyLimit?.toString() ?? '');
  const [fiveHour, setFiveHour] = useState(lead.fiveHourLimit?.toString() ?? '');
  const [planStop, setPlanStop] = useState(lead.planStopPercent?.toString() ?? '');
  const [minutes, setMinutes] = useState(String(lead.turnMinutes));
  const [turnTokens, setTurnTokens] = useState(String(lead.turnTokens));
  const [runs, setRuns] = useState(String(lead.turnRuns));
  const [autoApprove, setAutoApprove] = useState(lead.autoApprove);
  const [problems, setProblems] = useState<Record<string, string>>({});

  function submit(event: FormEvent) {
    event.preventDefault();
    const monthlyLimit = limitOf(limit);
    const fiveHourLimit = limitOf(fiveHour);
    const planStopPercent = limitOf(planStop, 100);
    const turnMinutes = rangeOf(minutes, 10, 720);
    const turnTokensValue = rangeOf(turnTokens, 100_000, 10_000_000);
    const turnRuns = rangeOf(runs, 5, 200);
    setProblems({
      ...(name.trim() === '' ? { name: '이름을 적어 주세요' } : {}),
      ...(monthlyLimit === undefined ? { limit: '1 이상의 정수를 입력해 주세요' } : {}),
      ...(fiveHourLimit === undefined ? { fiveHour: '1 이상의 정수를 입력해 주세요' } : {}),
      ...(planStopPercent === undefined ? { planStop: '1~100 사이의 정수를 입력해 주세요' } : {}),
      ...(turnMinutes === undefined ? { minutes: '10~720 사이의 정수를 입력해 주세요' } : {}),
      ...(turnTokensValue === undefined
        ? { turnTokens: '100000~10000000 사이의 정수를 입력해 주세요' }
        : {}),
      ...(turnRuns === undefined ? { runs: '5~200 사이의 정수를 입력해 주세요' } : {}),
    });
    if (
      name.trim() === '' ||
      monthlyLimit === undefined ||
      fiveHourLimit === undefined ||
      planStopPercent === undefined ||
      turnMinutes === undefined ||
      turnTokensValue === undefined ||
      turnRuns === undefined
    )
      return;
    onSubmit({
      name: name.trim(),
      tool,
      model: runtime.model.trim(),
      effort: runtime.effort,
      monthlyLimit,
      fiveHourLimit,
      planStopPercent,
      reviewerId: reviewerId || null,
      reviewRounds: rounds,
      turnMinutes,
      turnTokens: turnTokensValue,
      turnRuns,
      autoApprove,
    });
  }

  return (
    <form className="panel" onSubmit={submit} aria-label="Moda 에이전트 설정">
      <div className="field">
        <label htmlFor={`${id}-name`}>이름</label>
        <input
          id={`${id}-name`}
          className="input"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
        <small>대화에서 이 이름으로 불러요</small>
        {problems.name && <p className="error">{problems.name}</p>}
      </div>
      <div className="field">
        <label htmlFor={`${id}-tool`}>AI 도구</label>
        <select
          id={`${id}-tool`}
          className="input"
          value={tool}
          onChange={(e) => {
            setTool(e.target.value);
            const next = engines.find((x) => x.name === e.target.value);
            setRuntime(runtimeFor(next?.efforts ?? [], runtime));
          }}
        >
          {engines.map((e) => (
            <option key={e.name} value={e.name}>
              {e.label}
            </option>
          ))}
        </select>
      </div>
      <RuntimeFields id={`${id}-runtime`} tool={tool} value={runtime} onChange={setRuntime} />
      <ReviewerField
        id={`${id}-reviewer`}
        value={reviewerId}
        tool={tool}
        self={lead.id}
        agents={agents}
        onChange={setReviewerId}
      />
      <div className="field">
        <label htmlFor={`${id}-rounds`}>검토 회차</label>
        <select
          id={`${id}-rounds`}
          className="input"
          value={rounds}
          onChange={(e) => setRounds(Number(e.target.value))}
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n}번
            </option>
          ))}
        </select>
        <small>
          만든 결과는 기계 검사 · 검토 점수 · Moda 판단을 거쳐요. 통과하면 바로 끝나고, 떨어지면 이
          회차까지 고쳐 다시 봐요. 결과 카드에는 가장 나은 회차 하나만 실려요. Moda도 바꾸고 알려요
        </small>
      </div>
      <LimitField
        id={`${id}-limit`}
        label="월 한도 (토큰)"
        value={limit}
        help="비우면 한도 없음. 넘기면 자동 중지 후 승인 요청"
        problem={problems.limit}
        onChange={setLimit}
      />
      <LimitField
        id={`${id}-five-hour`}
        label="5시간 한도 (토큰)"
        value={fiveHour}
        help="비우면 한도 없음. 닿으면 새 대화의 일만 쉬고 시간이 지나면 다시 시작"
        problem={problems.fiveHour}
        onChange={setFiveHour}
      />
      <LimitField
        id={`${id}-plan-stop`}
        label="구독 사용률 N%에서 멈춤"
        value={planStop}
        help="1~100. 비우면 멈추지 않음"
        problem={problems.planStop}
        onChange={setPlanStop}
      />
      <LimitField
        id={`${id}-turn-minutes`}
        label="요청 하나의 시간 (분)"
        value={minutes}
        help="10~720. 승인을 기다린 시간은 빼요. 넘으면 멈추고 가장 나은 회차로 정리"
        problem={problems.minutes}
        onChange={setMinutes}
      />
      <LimitField
        id={`${id}-turn-tokens`}
        label="요청 하나의 토큰 (API 키)"
        value={turnTokens}
        help="100,000~10,000,000. API 키로 쓴 것만 더해요. 구독은 세지 않아요"
        problem={problems.turnTokens}
        onChange={setTurnTokens}
      />
      <LimitField
        id={`${id}-turn-runs`}
        label="요청 하나의 실행 수"
        value={runs}
        help="5~200. 80%를 넘으면 대화에 알려요. Moda도 바꾸고 알려요"
        problem={problems.runs}
        onChange={setRuns}
      />
      <div className="field">
        <label className="check">
          <input
            type="checkbox"
            checked={autoApprove}
            onChange={(e) => setAutoApprove(e.target.checked)}
          />
          자동 모드
        </label>
        <small>
          켜면 추천 목록의 MCP 붙이기와 읽기만 하는 API 붙이기도 Moda가 승인하고 알려요. 로그인 ·
          머지 · 바깥 게시 · 돈 드는 부르기는 그대로 승인 필요. 지우기 · 보내기 · 결제는 요청부터
          막혀요
        </small>
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <SaveButton busy={busy} saved={saved} className="cta small" />
      </div>
    </form>
  );
}
