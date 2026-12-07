'use client';

import { ago } from '../../../_lib/time-ago';
import { share } from '../../../_task/labels';
import type { ServiceKeyLine } from '../../../_task/types';
import { CopyButton } from '../../../_ui/CopyButton';
import { usd } from '../../ai/cost';
import { ServiceRunsPanel } from './ServiceRunsPanel';

/** 큐 한 줄: 도는 것 · 기다리는 것 · 가장 오래 기다린 것 */
const queueLine = (k: ServiceKeyLine) =>
  [
    `도는 ${k.running} / ${k.concurrency}`,
    `기다리는 ${k.waiting} / ${k.queueMax}`,
    k.oldestWaitAt ? `가장 오래 ${ago(k.oldestWaitAt)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

// 바깥 연결 키 하나 (시안 ④): 이름 · 마지막 사용, 큐, 이번 달 예산 막대, 결과 받기(웹훅 · 서명 비밀), 최근 요청.
// 그리기만 한다. 고치기 · 끊기 · 비밀 보기는 패널이 돌린다
export function ServiceKeyCard({
  line,
  secret,
  busy,
  onEdit,
  onRevoke,
  onSecret,
}: {
  line: ServiceKeyLine;
  /** 패널이 읽어 온 웹훅 서명 비밀 (보기를 누른 뒤에만) */
  secret: string | null;
  busy: boolean;
  onEdit: () => void;
  onRevoke: () => void;
  onSecret: () => void;
}) {
  const k = line;
  const spent = k.spentMicros;
  const over = spent >= k.budgetMicros;
  return (
    <section className="panel stack" aria-label={k.label}>
      <div className="row">
        <div className="item-main">
          <b>{k.label}</b>
          <small>
            {[
              'moida_svc_…',
              k.lastUsedAt ? `마지막 사용 ${ago(k.lastUsedAt)}` : '아직 쓰지 않음',
              `만든 때 ${ago(k.createdAt)}`,
            ].join(' · ')}
          </small>
        </div>
        <button type="button" className="ghost" disabled={busy} onClick={onEdit}>
          편집
        </button>
        <button type="button" className="ghost danger" disabled={busy} onClick={onRevoke}>
          끊기
        </button>
      </div>

      <div className="usage">
        <div className="usage-text">
          <span>큐</span>
          <span className="mono">{queueLine(k)}</span>
        </div>
      </div>

      <div className="usage">
        <div className="usage-text">
          <span>이번 달 예산</span>
          <span className={over ? 'mono strong' : 'mono'}>
            {usd(spent / 1_000_000)} / {usd(k.budgetMicros / 1_000_000)} ·{' '}
            {share(spent, k.budgetMicros)}
            {over ? ' · 다 씀, 새 요청 받지 않음' : ''}
          </span>
        </div>
        <div className="bar" aria-hidden="true">
          <i
            style={{
              width: `${k.budgetMicros > 0 ? Math.min(100, (spent / k.budgetMicros) * 100) : 100}%`,
            }}
          />
        </div>
      </div>

      <div className="stack">
        <b>결과 받기</b>
        {k.webhookUrl ? (
          <>
            <small className="mono">POST {k.webhookUrl}</small>
            <small className="note">
              머리글 X-Moida-Signature (HMAC-SHA256)로 확인해요. 웹훅은 알림이라 받으면 GET으로 다시
              읽어요
            </small>
            {secret ? (
              <div className="row">
                <code className="pre-wrap">{secret}</code>
                <CopyButton text={secret} label="비밀 복사" />
              </div>
            ) : (
              <button type="button" className="ghost small" disabled={busy} onClick={onSecret}>
                서명 비밀 보기
              </button>
            )}
          </>
        ) : (
          <small className="note">
            웹훅 없음 · 바깥 서비스가 GET /api/ext/v1/runs/:id로 읽어요
          </small>
        )}
      </div>

      <ServiceRunsPanel keyId={k.id} />
    </section>
  );
}
