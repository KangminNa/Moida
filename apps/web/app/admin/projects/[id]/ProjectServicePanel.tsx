'use client';

import { useRef, useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useServiceKeys } from '../../../_task/live';
import type { ServiceKey, ServiceKeyMade, ServiceKeySecrets } from '../../../_task/types';
import { CopyButton } from '../../../_ui/CopyButton';
import { ServiceKeyCard } from './ServiceKeyCard';
import { type ServiceKeyChanges, ServiceKeyForm } from './ServiceKeyForm';

/** 프로젝트마다 살아 있는 키 수 (서버 ServiceKey.LIVE_MAX) */
const LIVE_MAX = 5;
const CONFLICT = '이미 바뀐 키예요. 최신 내용을 다시 읽었어요';

// 바깥 연결 (docs/바깥연결.md, 2026-12-07, 시안 ④): 따로 배포한 서비스가 키 하나로 Moda 에이전트에게 일을 맡긴다.
// 요청은 서명(X-Moida-Signature)과 함께 와서 키마다 큐에 쌓여 차례로 돌고, 결과는 웹훅 POST로 돌려준다(GET은 다시 읽기).
// 키 원문은 만든 이 화면에서 한 번, 서명 비밀은 서버 키에서 만들어 "서명 비밀 보기"로 다시 본다
export function ProjectServicePanel({ projectId, open }: { projectId: string; open: boolean }) {
  const keys = useServiceKeys(projectId);
  const act = useAction();
  const [editing, setEditing] = useState<string | null>(null);
  const [made, setMade] = useState<ServiceKeyMade | null>(null);
  const [secrets, setSecrets] = useState<Record<string, ServiceKeySecrets>>({});
  const requestId = useRef<string | null>(null);
  const items = keys.data?.items ?? null;
  const endpoint = keys.data?.endpoint ?? made?.endpoint ?? null;

  async function create(changes: ServiceKeyChanges) {
    requestId.current ??= crypto.randomUUID();
    const rid = requestId.current;
    const reply = await act.run(
      'create',
      () =>
        api<ServiceKeyMade>('POST', `/api/projects/${projectId}/service-keys`, {
          requestId: rid,
          ...changes,
          webhookUrl: changes.webhookUrl || null,
        }),
      { done: '키 만듦', reload: keys.reload },
    );
    if (!reply?.ok) return;
    requestId.current = null;
    setEditing(null);
    if (reply.data.token) setMade(reply.data);
  }

  async function edit(current: ServiceKey, changes: ServiceKeyChanges) {
    const reply = await act.run(
      current.id,
      () =>
        api('PATCH', `/api/service-keys/${current.id}`, {
          ...changes,
          webhookUrl: changes.webhookUrl || null,
          version: current.version,
        }),
      { done: '키 저장', reload: keys.reload, conflict: CONFLICT },
    );
    if (reply?.ok) setEditing(null);
  }

  function revoke(id: string, label: string) {
    if (
      !window.confirm(
        `${label} 키를 끊을까요? 그 키로 오는 요청은 바로 막히고 기다리던 요청은 거둬요. 되살릴 수 없어요`,
      )
    )
      return;
    if (made?.key.id === id) setMade(null);
    void act.run(id, () => api('POST', `/api/service-keys/${id}/revoke`), {
      done: '키 끊음',
      reload: keys.reload,
    });
  }

  async function showSecret(id: string) {
    const reply = await act.run(id, () =>
      api<ServiceKeySecrets>('GET', `/api/service-keys/${id}/secrets`),
    );
    if (reply?.ok) setSecrets((s) => ({ ...s, [id]: reply.data }));
  }

  return (
    <section className="stack" aria-label="바깥 연결">
      <section className="panel stack" aria-label="흐름">
        <b>흐름</b>
        <p className="mono">
          바깥 서비스 → 서명한 POST /api/ext/v1/runs → 큐 → Moda 에이전트 → 검토 → 웹훅 POST
        </p>
        <small className="note">
          요청에 완료 조건(doneWhen) · 하지 말 것(mustNot) · 답 모양(output.schema)을 실으면 검토가
          그 기준으로 봐요. 결과는 웹훅 본문에 다 실려 가고, GET은 놓친 것을 다시 읽을 때 써요.
          보내기 · 배포는 바깥 서비스가 해요. 승인이 필요한 일은 하지 않고, API 키로 로그인한
          엔진으로만 돌아요 (설정 › AI)
        </small>
        {endpoint && (
          <div className="row">
            <code className="pre-wrap">{endpoint}</code>
            <CopyButton text={endpoint} label="주소 복사" />
          </div>
        )}
      </section>

      {keys.error && <p className="error">{keys.error}</p>}
      {act.problem && editing === null && <p className="error">{act.problem}</p>}

      {made?.token && (
        <section className="panel stack" aria-label="새 키">
          <b>{made.key.label}</b>
          <small className="note">
            키는 이 화면을 떠나면 다시 볼 수 없어요. 키와 서명 비밀을 바깥 서비스의 비밀
            저장소(GitHub Actions secrets · 환경 변수)에 넣어 두세요
          </small>
          <code className="pre-wrap">{made.token}</code>
          <div className="row">
            <CopyButton text={made.token} label="키 복사" />
            {made.requestSecret && (
              <CopyButton text={made.requestSecret} label="요청 서명 비밀 복사" />
            )}
            {made.webhookSecret && <CopyButton text={made.webhookSecret} label="웹훅 비밀 복사" />}
          </div>
        </section>
      )}

      {items === null ? (
        !keys.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 && editing !== 'new' ? (
        <p className="rows-empty">아직 만든 키 없음</p>
      ) : (
        items.map((k) =>
          editing === k.id ? (
            <ServiceKeyForm
              key={`${k.id}:${k.version}`}
              current={k}
              busy={act.busy !== null}
              problem={act.problem}
              onSubmit={(changes) => void edit(k, changes)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <ServiceKeyCard
              key={k.id}
              line={k}
              secrets={secrets[k.id] ?? null}
              busy={act.busy !== null || !open}
              onEdit={() => setEditing(k.id)}
              onRevoke={() => revoke(k.id, k.label)}
              onSecret={() => void showSecret(k.id)}
            />
          ),
        )
      )}

      {open &&
        items !== null &&
        (editing === 'new' ? (
          <ServiceKeyForm
            current={null}
            busy={act.busy !== null}
            problem={act.problem}
            onSubmit={(changes) => void create(changes)}
            onCancel={() => setEditing(null)}
          />
        ) : items.length < LIVE_MAX ? (
          <button type="button" className="cta small" onClick={() => setEditing('new')}>
            키 만들기
          </button>
        ) : (
          <small className="note">
            키는 프로젝트마다 {LIVE_MAX}개까지예요. 쓰지 않는 것을 끊어요
          </small>
        ))}
    </section>
  );
}
