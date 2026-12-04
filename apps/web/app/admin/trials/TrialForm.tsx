'use client';

import { useState } from 'react';
import type { ConfigTrialKind } from '../../../../server/src/modules/task/task.tables';
import type { TrialList } from '../../_task/types';

/** 견줄 것 (서버 CONFIG_TRIAL_KIND, 화면에 이 순서로) */
export const TRIAL_KINDS: Record<ConfigTrialKind, string> = {
  model: '모델',
  engine: '엔진',
  connector: '커넥터',
  prompt: '지시문 틀',
  tool_text: '도구 설명',
};

export type TrialBody = {
  kind: ConfigTrialKind;
  agentId?: string;
  candidate: string;
  reason: string;
  costMargin: number;
};

// 견주기 열기: 무엇을 · 어느 에이전트에 · 무엇으로 바꿔 볼지. 지시문 틀은 에이전트 없이 콘솔 버전 번호로,
// 도구 설명은 에이전트 없이 "<도구>@<버전>"(설정 › 도구 설명에서 쓰지 않고 쌓은 버전)으로 견준다
export function TrialForm({
  choices,
  margin,
  busy,
  onSubmit,
}: {
  choices: TrialList['choices'];
  margin: number;
  busy: boolean;
  onSubmit: (body: TrialBody) => void;
}) {
  const [kind, setKind] = useState<ConfigTrialKind>('model');
  const [agentId, setAgentId] = useState(choices.agents[0]?.id ?? '');
  const [candidate, setCandidate] = useState('');
  const [reason, setReason] = useState('');
  const [costMargin, setCostMargin] = useState(margin);
  const prompt = kind === 'prompt';
  const agentless = prompt || kind === 'tool_text';
  const agent = choices.agents.find((a) => a.id === agentId);
  const options: { value: string; label: string }[] | null =
    kind === 'engine'
      ? choices.engines.filter((e) => e !== agent?.tool).map((e) => ({ value: e, label: e }))
      : kind === 'connector'
        ? choices.connectors
            .filter((c) => !agent?.connectors.includes(c))
            .map((c) => ({ value: c, label: c }))
        : prompt
          ? choices.prompts
              .filter((p) => !p.active)
              .map((p) => ({
                value: String(p.revision),
                label: `버전 ${p.revision}${p.note ? ` · ${p.note}` : ''}`,
              }))
          : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    onSubmit({
      kind,
      ...(agentless ? {} : { agentId }),
      candidate: candidate.trim(),
      reason: reason.trim(),
      costMargin,
    });
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="견주기 열기">
      <div className="row">
        <select
          className="input"
          aria-label="견줄 것"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as ConfigTrialKind);
            setCandidate('');
          }}
        >
          {(Object.keys(TRIAL_KINDS) as ConfigTrialKind[]).map((k) => (
            <option key={k} value={k}>
              {TRIAL_KINDS[k]}
            </option>
          ))}
        </select>
        {!agentless && (
          <select
            className="input"
            aria-label="에이전트"
            value={agentId}
            onChange={(e) => {
              setAgentId(e.target.value);
              setCandidate('');
            }}
          >
            {choices.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.tool}
                {a.model ? ` ${a.model}` : ''}
              </option>
            ))}
          </select>
        )}
        {options ? (
          <select
            className="input"
            aria-label="바꿔 볼 값"
            value={candidate}
            onChange={(e) => setCandidate(e.target.value)}
          >
            <option value="">고르기</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="input"
            aria-label={kind === 'tool_text' ? '바꿔 볼 도구 설명' : '바꿔 볼 모델'}
            placeholder={
              kind === 'tool_text' ? '도구@버전 (예: delegate_task@2)' : '모델 (예: sonnet)'
            }
            maxLength={120}
            value={candidate}
            onChange={(e) => setCandidate(e.target.value)}
          />
        )}
      </div>
      <input
        className="input"
        aria-label="까닭"
        placeholder="까닭 (500자까지)"
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <label className="row">
        <span className="label-mono">비용 여유 %</span>
        <input
          className="input"
          type="number"
          min={0}
          max={200}
          value={costMargin}
          onChange={(e) => setCostMargin(Number(e.target.value))}
        />
      </label>
      <div className="row">
        <button
          type="submit"
          className="cta small"
          disabled={busy || candidate.trim() === '' || (!agentless && agentId === '')}
        >
          열기
        </button>
      </div>
    </form>
  );
}
