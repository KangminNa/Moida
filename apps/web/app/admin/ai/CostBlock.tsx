'use client';

import { Fragment } from 'react';
import { engineLabel } from '../../_task/labels';
import { useEngines } from '../../_task/live';
import type { UsageCost } from '../../_task/types';
import { costLine } from './cost';

const METHOD_LABELS: Readonly<Record<string, string>> = {
  api_key: 'API 키',
  subscription: '구독',
};

// 이번 달 비용 (설정 › AI, 2026-12-01): 실행마다 쓴 토큰 × 가격표, Claude는 CLI가 알린 비용.
// API 키는 실제로 나가는 돈의 추정이고, 구독은 정액이라 "API였다면"의 참고값이다. 가격을 넣지 않은 엔진은 가격 모름으로 센다
export function CostBlock({ cost }: { cost: UsageCost | null }) {
  const engines = useEngines();
  if (!cost) return null;
  const month = new Date(cost.since).toLocaleDateString('ko-KR', { month: 'long' });
  return (
    <section className="panel" aria-label="이번 달 비용">
      <h2>{month} 비용</h2>
      <p className="mono strong">{costLine(cost)}</p>
      {cost.prices === 0 && (
        <p className="note">가격표가 비어 있어요. 아래 가격표에 엔진의 가격을 넣으면 계산해요</p>
      )}
      {cost.byEngine.length > 0 && (
        <dl className="kv">
          {cost.byEngine.map((line) => (
            <Fragment key={`${line.tool}-${line.method}`}>
              <dt>
                {engineLabel(engines, line.tool ?? '')} · {METHOD_LABELS[line.method ?? ''] ?? ''}
              </dt>
              <dd>
                {costLine(line)} · {line.runs}회
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
      {cost.byAgent.length > 0 && (
        <details className="more">
          <summary>에이전트마다</summary>
          <dl className="kv">
            {cost.byAgent.map((line) => (
              <Fragment key={line.agentId ?? 'none'}>
                <dt>{line.name ?? '에이전트 없는 일'}</dt>
                <dd>{costLine(line)}</dd>
              </Fragment>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}
