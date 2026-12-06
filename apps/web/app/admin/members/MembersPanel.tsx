'use client';

import { useMembers } from '../../_account/live';
import { when } from '../../_task/labels';

// 가입한 회원: 지금 수 · 탈퇴 수 · 최근 50명(메일 · 가입한 때)
export function MembersPanel() {
  const readers = useMembers();
  const data = readers.data;
  return (
    <section className="panel" aria-labelledby="readers-list">
      <div className="sec-title flat">
        <h2 id="readers-list">가입한 회원</h2>
      </div>
      {readers.error && <p className="error">{readers.error}</p>}
      {!data ? (
        !readers.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <>
          <p className="note">
            {data.total}명 · 탈퇴 {data.left}명
          </p>
          {data.recent.length === 0 ? (
            <p className="rows-empty">아직 가입 없음</p>
          ) : (
            <ul className="list" aria-label="최근 가입">
              {data.recent.map((r) => (
                <li key={r.id} className="item">
                  <div className="item-main">
                    <b>{r.email}</b>
                    <small>{when(r.joinedAt)} 가입</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
