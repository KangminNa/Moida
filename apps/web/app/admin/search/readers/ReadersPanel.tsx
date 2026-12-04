'use client';

import { useReaders } from '../../../_search/live';
import { when } from '../../../_task/labels';

// 가입한 사람: 지금 수 · 탈퇴 수 · 최근 50명(메일 · 가입한 때 · 받은 글 수)
export function ReadersPanel() {
  const readers = useReaders();
  const data = readers.data;
  return (
    <section className="panel" aria-labelledby="readers-list">
      <div className="sec-title flat">
        <h2 id="readers-list">가입한 사람</h2>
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
                    <small>
                      {when(r.joinedAt)} 가입 · 받은 글 {r.uses}개
                    </small>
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
