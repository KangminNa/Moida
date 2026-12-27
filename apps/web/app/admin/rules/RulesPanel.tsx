'use client';

import { type Action, useAction } from '../../_lib/use-action';
import { useSessionRules } from '../../_session/live';
import type { SessionRule } from '../../_session/types';
import { RuleRow } from './RuleRow';
import './rules.css';

// 되풀이한 말의 목록 (2026-12-27): 켜진 것(안 지켜진 것부터) · 한 번 말한 것 · 끈 것. 근거를 보고 고치거나 끈다
export function RulesPanel() {
  const rules = useSessionRules();
  const action = useAction();
  if (rules.data === null)
    return rules.error ? (
      <p className="error">{rules.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const all = rules.data.rules;
  const of = (state: SessionRule['state']) => all.filter((r) => r.state === state);
  const [active, candidate, off] = [of('active'), of('candidate'), of('off')];
  const list = (some: readonly SessionRule[]) => (
    <Rows rules={some} action={action} reload={rules.reload} />
  );
  return (
    <div className="rules">
      <p className="note">
        여러 대화에서 되풀이한 말을 모아 다음 세션에 붙여요. 다른 대화에서 두 번 말하거나 "항상 ·
        앞으로"라고 하면 켜져요. AI가 꼭 지킨다는 뜻은 아니라서 다시 말한 횟수도 함께 보여요
      </p>
      {(action.problem ?? rules.error) && <p className="error">{action.problem ?? rules.error}</p>}
      {active.length > 0 ? (
        list(active)
      ) : (
        <p className="note rows-empty">켜진 규칙이 없어요. 세션이 모이면 하나씩 생겨요</p>
      )}
      {candidate.length > 0 && (
        <section aria-label="한 번 말한 것">
          <h2>
            한 번 말한 것 <span className="note">아직 붙이지 않아요</span>
          </h2>
          {list(candidate)}
        </section>
      )}
      {off.length > 0 && (
        <details className="rules-off">
          <summary>끈 규칙 {off.length}</summary>
          {list(off)}
        </details>
      )}
    </div>
  );
}

function Rows({
  rules,
  action,
  reload,
}: {
  rules: readonly SessionRule[];
  action: Action;
  reload: () => unknown;
}) {
  return (
    <ul className="rule-list">
      {rules.map((r) => (
        <RuleRow key={r.id} rule={r} action={action} reload={reload} />
      ))}
    </ul>
  );
}
