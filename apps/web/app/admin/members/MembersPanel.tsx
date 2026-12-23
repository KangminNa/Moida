'use client';

import { useMembers, useTeam } from '../../_account/team';
import type { Member } from '../../_account/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { InvitePanel } from './InvitePanel';
import './members.css';

/** 팀원 목록과 내보내기. 내보내면 로그인과 기기 연결이 바로 끝나고 남긴 세션은 그대로 있다 */
export function MembersPanel() {
  const members = useMembers();
  const { admin } = useTeam();
  const removing = useAction();
  const all = members.data?.members ?? [];
  const here = all.filter((m) => !m.endedAt);
  const gone = all.filter((m) => m.endedAt);

  function remove(m: Member) {
    if (
      !window.confirm(
        `${m.name}님을 내보낼까요? 로그인과 연결한 컴퓨터가 바로 끊겨요. 남긴 세션은 그대로 있어요`,
      )
    )
      return;
    void removing.run(m.id, () => api('POST', `/api/members/${m.id}/remove`), {
      done: `${m.name}님을 내보냈어요`,
      reload: members.reload,
    });
  }

  const problem = members.error ?? removing.problem;
  return (
    <>
      <header className="page-head">
        <div>
          <h1>팀원</h1>
          <p>팀의 세션은 모두 함께 봐요. 일은 각자 자기 컴퓨터에서 해요</p>
        </div>
      </header>
      {problem && <p className="error">{problem}</p>}
      {admin && <InvitePanel />}
      {!members.data ? (
        !members.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <ul className="list" aria-label="팀원 목록">
          {here.map((m) => (
            <li key={m.id} className="row member-row">
              <span className="item-main">
                <b>
                  {m.name}
                  {m.me && <span className="pill">나</span>}
                  {m.role === 'admin' && <span className="pill">관리자</span>}
                </b>
                <small>
                  {m.login && `${m.login} · `}
                  {when(m.joinedAt)}부터
                </small>
              </span>
              {admin && m.role === 'member' && (
                <button
                  type="button"
                  className="ghost small"
                  disabled={removing.busy !== null}
                  onClick={() => remove(m)}
                >
                  내보내기
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {gone.length > 0 && (
        <details className="member-gone">
          <summary>내보낸 사람 {gone.length}</summary>
          <ul className="list">
            {gone.map((m) => (
              <li key={m.id} className="row member-row">
                <span className="item-main">
                  <b>{m.name}</b>
                  <small>{m.endedAt && `${when(m.endedAt)}에 내보냄`}</small>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
