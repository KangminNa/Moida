'use client';

import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useRules } from '../../../_search/live';
import type { Rule } from '../../../_search/types';
import { when } from '../../../_task/labels';
import { RULE_KINDS, type RuleDraft, RuleForm } from './RuleForm';

const CONFLICT = '이미 바뀐 규칙이에요. 최신 내용을 다시 읽었어요';
const STATUS: Record<Rule['status'], string> = {
  active: '쓰는 중',
  candidate: '후보',
  retired: '그만 씀',
};

/** 값 칸을 한 줄로 */
function valueText(rule: Rule): string {
  const v = rule.value;
  if (Array.isArray(v.words)) return v.words.join(', ');
  if (Array.isArray(v.categories)) return v.categories.join(', ');
  return String(v.code ?? v.span ?? v.category ?? '');
}

// 규칙 목록 · 쓰기 · 그만 쓰기. 같은 종류 · 낱말의 쓰는 규칙은 하나라 바꾸려면 옛 규칙을 그만 쓰고 새로 쓴다
export function RulesPanel() {
  const rules = useRules();
  const action = useAction();
  const items = rules.data?.items;

  function add(rule: RuleDraft) {
    void action.run(
      'add',
      () => api('POST', '/api/search/rules', { ...rule, requestId: crypto.randomUUID() }),
      { done: '규칙 더함', reload: rules.reload },
    );
  }

  function setStatus(rule: Rule, status: 'active' | 'retired') {
    void action.run(
      rule.id,
      () => api('PATCH', `/api/search/rules/${rule.id}`, { status, version: rule.version }),
      {
        done: status === 'active' ? '규칙 씀' : '규칙 그만 씀',
        reload: rules.reload,
        conflict: CONFLICT,
      },
    );
  }

  const kindName = (key: string) => RULE_KINDS.find((k) => k.key === key)?.name ?? key;

  return (
    <section className="panel" aria-labelledby="rules-list">
      <div className="sec-title flat">
        <h2 id="rules-list">질문 읽기 규칙</h2>
      </div>
      <p className="note">
        날짜 표현과 흔한 버릴 말은 기본으로 들어 있어요. 같은 낱말로 규칙을 쓰면 기본 대신 그 규칙을
        써요.
      </p>
      {(rules.error ?? action.problem) && <p className="error">{rules.error ?? action.problem}</p>}
      <RuleForm busy={action.busy !== null} onSubmit={add} />
      {items === undefined ? (
        !rules.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">아직 규칙 없음</p>
      ) : (
        <ul className="list" aria-label="규칙 목록">
          {items.map((rule) => (
            <li key={rule.id} className="item">
              <div className="item-main">
                <b>
                  {rule.term} <small>· {kindName(rule.kind)}</small>
                </b>
                <small>
                  {valueText(rule) || '값 없음'} · {STATUS[rule.status]} ·{' '}
                  {rule.createdBy === 'owner' ? '직접 씀' : 'AI 제안'} · {when(rule.createdAt)}
                </small>
              </div>
              {rule.status === 'active' ? (
                <button
                  type="button"
                  className="ghost"
                  disabled={action.busy !== null}
                  onClick={() => setStatus(rule, 'retired')}
                >
                  그만 쓰기
                </button>
              ) : (
                <button
                  type="button"
                  className="ghost"
                  disabled={action.busy !== null}
                  onClick={() => setStatus(rule, 'active')}
                >
                  쓰기
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
