'use client';

import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { when } from '../../../_task/labels';
import { GRANT_STATE_LABELS, ROLE_LABELS, ROLES } from '../../../_workshop/labels';
import { useRoomKeys } from '../../../_workshop/live';
import type { GrantLine, Role, RoomDetail } from '../../../_workshop/types';
import { InviteBox } from './InviteBox';
import '../../../_workshop/work.css';

const CONFLICT = '이미 바뀐 참여예요. 최신 내용을 다시 읽었어요';

// 참여 탭 (docs/작업장.md 5장 · 12.4): 참여 청함(승인 · 거절), 참여 중 · 초대 보냄(권한 바꾸기 · 빼기), 끝난 참여.
// 프로젝트로 받은 참여도 함께 보인다 (그 프로젝트의 모든 작업에 닿는다). 초대 · 참여 링크는 InviteBox.
// 회원이 붙인 자기 AI(W3d)는 회원마다 "AI 연결 n"으로 보이고 관리자가 끊을 수 있다
export function RoomPeople({ detail, reload }: { detail: RoomDetail; reload: () => unknown }) {
  const act = useAction();
  const { room, grants } = detail;
  const requested = grants.filter((g) => g.state === 'requested');
  const live = grants.filter((g) => g.state === 'active' || g.state === 'invited');
  const ended = grants.filter((g) => g.state === 'declined' || g.state === 'left');
  const keys = useRoomKeys(room.id);
  const keysOf = (g: GrantLine) =>
    (keys.data?.items ?? []).filter((k) => k.memberId === g.memberId);

  function revokeKey(id: string) {
    if (!window.confirm('이 AI 연결을 끊을까요? 그 AI는 바로 이 작업에 닿지 못해요')) return;
    void act.run(id, () => api('POST', `/api/room-keys/${id}/revoke`), {
      done: 'AI 연결 끊음',
      reload: keys.reload,
    });
  }

  const aiOf = (g: GrantLine) => {
    const mine = keysOf(g);
    if (mine.length === 0) return null;
    return (
      <details>
        <summary className="note">AI 연결 {mine.length}</summary>
        <ul className="list">
          {mine.map((k) => (
            <li key={k.id} className="list-cell app-row">
              <div className="item-main">
                <b>{k.label}</b>
                <small>
                  {when(k.expiresAt)}까지 ·{' '}
                  {k.lastUsedAt ? `마지막 사용 ${when(k.lastUsedAt)}` : '아직 쓰지 않음'}
                </small>
              </div>
              <button
                type="button"
                className="ghost"
                disabled={act.busy !== null}
                onClick={() => revokeKey(k.id)}
              >
                끊기
              </button>
            </li>
          ))}
        </ul>
      </details>
    );
  };

  function decide(g: GrantLine, approve: boolean) {
    void act.run(
      g.id,
      () =>
        api('POST', `/api/grants/${g.id}/${approve ? 'approve' : 'reject'}`, {
          version: g.version,
        }),
      { done: approve ? '참여 승인' : '참여 거절', reload, conflict: CONFLICT },
    );
  }

  function change(g: GrantLine, body: { role: Role } | { remove: true }) {
    if (
      'remove' in body &&
      !window.confirm(`${g.email ?? '이 회원'}을 이 작업에서 뺄까요? 다시 초대할 수 있어요`)
    )
      return;
    void act.run(g.id, () => api('PATCH', `/api/grants/${g.id}`, { ...body, version: g.version }), {
      done: 'remove' in body ? '참여에서 뺌' : '권한 바꿈',
      reload,
      conflict: CONFLICT,
    });
  }

  const who = (g: GrantLine) => (
    <div className="item-main">
      <b>
        {g.email ?? '탈퇴한 회원'} {g.projectId && <span className="pill">프로젝트 참여</span>}
      </b>
      <small>
        {GRANT_STATE_LABELS[g.state]} · {g.via === 'link' ? '참여 링크' : '초대'} ·{' '}
        {when(g.createdAt)}
      </small>
    </div>
  );

  return (
    <div className="room-board">
      {act.problem && <p className="error">{act.problem}</p>}
      {requested.length > 0 && (
        <section className="stack" aria-label="참여 청함">
          <b>참여 청함 {requested.length}</b>
          <ul className="list">
            {requested.map((g) => (
              <li key={g.id} className="list-cell app-row">
                {who(g)}
                <span className="pill">{ROLE_LABELS[g.role]}</span>
                <div className="row">
                  <button
                    type="button"
                    className="cta small"
                    disabled={act.busy !== null}
                    onClick={() => decide(g, true)}
                  >
                    승인
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={act.busy !== null}
                    onClick={() => decide(g, false)}
                  >
                    반려
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="stack" aria-label="참여한 사람">
        <b>참여 {live.length}</b>
        {live.length === 0 ? (
          <p className="rows-empty">아직 참여한 사람 없음</p>
        ) : (
          <ul className="people-list">
            {live.map((g) => (
              <li key={g.id} className="people-row">
                <span className="face" aria-hidden="true">
                  {(g.email ?? '?').slice(0, 1)}
                </span>
                <div className="stack">
                  {who(g)}
                  {aiOf(g)}
                </div>
                <div className="row">
                  <select
                    className="input"
                    aria-label="권한"
                    value={g.role}
                    disabled={act.busy !== null || room.archived}
                    onChange={(e) => change(g, { role: e.target.value as Role })}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ghost"
                    disabled={act.busy !== null}
                    onClick={() => change(g, { remove: true })}
                  >
                    빼기
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <small className="note">
          권한은 아래 것을 모두 포함해요: 보기 &lt; 댓글 &lt; 편집 &lt; 요청 &lt; 대화
        </small>
      </section>
      {!room.archived && <InviteBox room={room} joinLink={detail.joinLink} reload={reload} />}
      {ended.length > 0 && (
        <details>
          <summary className="note">끝난 참여 {ended.length}개</summary>
          <ul className="list">
            {ended.map((g) => (
              <li key={g.id} className="list-cell">
                {who(g)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
