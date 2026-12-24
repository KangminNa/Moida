'use client';

import { DID_WHY } from '../../_hub/did-why';
import { SCRIPT_STATUS_LABEL, waitingLabel } from '../../_hub/labels';
import { useHubScripts } from '../../_hub/live';
import type { HubScript } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import type { Action } from '../../_lib/use-action';

/** 아직 도는 상태 (멈출 수 있다) */
const LIVE: readonly HubScript['status'][] = ['sent', 'running', 'escalated'];

/** 허브 하나의 최근 스크립트: 목표 · 상태 · 요약 · 빠른 모델을 쓴 횟수, 도는 것은 멈추기 */
export function HubScripts({
  hubId,
  action,
  readOnly = false,
}: {
  hubId: string;
  action: Action;
  /** 남의 컴퓨터 (O5a) */
  readOnly?: boolean;
}) {
  const scripts = useHubScripts(hubId);
  const { reload } = scripts;

  const stop = (s: HubScript) => {
    if (!window.confirm(`"${s.goal}"를 멈출까요? 하던 단계에서 멈추고 다시 이어지지 않아요`))
      return;
    void action.run(`${hubId}:${s.id}`, () => api('POST', `/api/hub-scripts/${s.id}/stop`), {
      done: '스크립트를 멈췄어요',
      reload,
    });
  };

  if (scripts.error) return <p className="error">{scripts.error}</p>;
  if (scripts.data === null) return <p className="label-mono loading">불러오는 중…</p>;
  if (scripts.data.scripts.length === 0)
    return <p className="note rows-empty">아직 맡긴 스크립트 없음</p>;
  return (
    <ul className="list" aria-label="최근 스크립트">
      {scripts.data.scripts.map((s) => (
        <li key={s.id}>
          <div className="row">
            <b>{s.goal}</b>
            {s.dryRun && <span className="pill">미리 보기</span>}
            {s.origin === 'local' && (
              <span className="pill" title="앱 안의 Moda가 서버를 거치지 않고 돌렸어요">
                앱에서 바로
              </span>
            )}
            <span className={s.status === 'failed' || unfinished(s) ? 'pill strong' : 'pill'}>
              {unfinished(s)
                ? '못 끝냈어요'
                : (waitingLabel(s.waiting) ?? SCRIPT_STATUS_LABEL[s.status])}
            </span>
            {!readOnly && LIVE.includes(s.status) && (
              <button
                type="button"
                className="ghost"
                disabled={action.busy !== null}
                onClick={() => stop(s)}
              >
                멈추기
              </button>
            )}
          </div>
          <small className="note">
            {ago(s.createdAt)}
            {s.l2Turns > 0
              ? ` · 빠른 모델 ${s.l2Turns}번 (${Math.round(s.l2Ms / 100) / 10}초)`
              : ''}
            {summaryOf(s)}
            {questionOf(s.escalation)}
          </small>
        </li>
      ))}
    </ul>
  );
}

/** 화면을 보며 한 일이 목표까지 못 갔다 (스크립트의 상태는 끝남이다, D1c-1) */
function unfinished(s: HubScript): boolean {
  return s.status === 'done' && s.did?.done === false;
}

/** 못 끝낸 일은 "마쳤어요" 대신 까닭 */
function summaryOf(s: HubScript): string {
  if (unfinished(s)) return s.did?.why ? ` · ${DID_WHY[s.did.why]}` : '';
  return s.summary ? ` · ${s.summary}` : '';
}

/** 허브가 물은 것 ({ step, question })의 한 줄 */
function questionOf(escalation: unknown): string {
  if (!escalation || typeof escalation !== 'object') return '';
  const question = (escalation as { question?: unknown }).question;
  return typeof question === 'string' ? ` · 물음: ${question}` : '';
}
