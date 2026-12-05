'use client';

import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { PUBLISH_STATE_LABELS } from './labels';
import { useBoard, useRoomPublishes } from './live';
import { PublishDecideForm } from './PublishDecideForm';
import { PublishForm } from './PublishForm';
import type { Publish } from './types';

const CONFLICT = '이미 정한 계획이에요. 최신 내용을 다시 읽었어요';

// 작업의 발행 (docs/작업장.md 15.3 W4c): 글 · 카드뉴스의 버전 하나를 구독 메일 흐름 하나에 한 번 보내는 계획.
// 관리자 · 편집 권한 이상의 회원 · 에이전트가 올리고, 관리자(live)만 흐름을 골라 승인한다. 회원은 거두기만
export function PublishPanel({
  roomId,
  live,
  canPlan,
}: {
  roomId: string;
  /** 관리자 콘솔 (변경 신호 · 정하기) */
  live: boolean;
  /** 계획을 올릴 수 있는가 (편집 권한 이상 · 보관하지 않은 작업) */
  canPlan: boolean;
}) {
  const list = useRoomPublishes(roomId, live);
  const board = useBoard(roomId, live);
  const plan = useAction();
  const change = useAction();
  const items = board.data?.items ?? [];
  const targets = items
    .filter((i) => i.kind === 'post' || i.kind === 'card')
    .flatMap((i) => i.versions.map((v) => ({ label: `${i.title} v${v.n}`, versionId: v.id })));
  const titleOf = new Map(
    items.flatMap((i) => i.versions.map((v) => [v.id, `${i.title} v${v.n}`])),
  );

  function submit(req: { itemVersionId: string; subject: string; intro: string }) {
    void plan.run(
      'plan',
      () =>
        api('POST', `/api/rooms/${roomId}/publishes`, { requestId: crypto.randomUUID(), ...req }),
      { done: '발행 계획 올림', reload: list.reload },
    );
  }

  function withdraw(p: Publish) {
    if (!window.confirm('이 계획을 거둘까요? 거둔 계획은 다시 살리지 못해요')) return;
    void change.run(
      p.id,
      () => api('POST', `/api/publishes/${p.id}/withdraw`, { version: p.version }),
      { done: '계획 거둠', reload: list.reload, conflict: CONFLICT },
    );
  }

  function decide(p: Publish, approve: boolean, place: string | null, note: string) {
    void change.run(
      p.id,
      () =>
        api('POST', `/api/publishes/${p.id}/${approve ? 'approve' : 'reject'}`, {
          version: p.version,
          place: approve ? place : undefined,
          note: note === '' ? undefined : note,
        }),
      { done: approve ? '승인하고 보냄' : '계획 버림', reload: list.reload, conflict: CONFLICT },
    );
  }

  return (
    <div className="stack">
      {canPlan && (
        <PublishForm
          key={`${plan.done ?? 'plan'}:${targets.length}`}
          targets={targets}
          busy={plan.busy !== null}
          saved={plan.done === 'plan'}
          problem={plan.problem}
          onSubmit={submit}
        />
      )}
      {change.problem && <p className="error">{change.problem}</p>}
      {list.error && <p className="error">{list.error}</p>}
      {list.data === null ? (
        !list.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.data.items.length === 0 ? (
        <p className="rows-empty">발행 계획 없음</p>
      ) : (
        <ul className="list" aria-label="발행 계획">
          {list.data.items.map((p) => (
            <li key={p.id} className="list-cell">
              <PublishLine publish={p} title={titleOf.get(p.itemVersionId) ?? '결과물'} />
              {p.state === 'pending' &&
                (live ? (
                  <PublishDecideForm
                    busy={change.busy !== null}
                    aimed={p.place ?? null}
                    onDecide={(approve, place, note) => decide(p, approve, place, note)}
                  />
                ) : (
                  canPlan && (
                    <button
                      type="button"
                      className="ghost"
                      disabled={change.busy !== null}
                      onClick={() => withdraw(p)}
                    >
                      거두기
                    </button>
                  )
                ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 계획 한 줄: 제목 · 대상 버전 · 상태 · 보낸 수 (흐름의 이름은 관리자에게만 온다) */
export function PublishLine({ publish: p, title }: { publish: Publish; title: string }) {
  const by = p.byKind === 'agent' ? '에이전트' : p.byKind === 'owner' ? '관리자' : '회원';
  return (
    <div className="item-main">
      <strong>{p.subject}</strong>
      <small>
        {title} · {PUBLISH_STATE_LABELS[p.state]} · {by} · {when(p.createdAt)}
        {p.placeLabel && ` · ${p.placeLabel}`}
      </small>
      {p.progress && (
        <small>
          받는 사람 {p.progress.readers}명 · 보냄 {p.progress.sent}
          {p.progress.failed > 0 && ` · 실패 ${p.progress.failed}`}
        </small>
      )}
      {p.note && <p className="note">관리자 메모: {p.note}</p>}
    </div>
  );
}
