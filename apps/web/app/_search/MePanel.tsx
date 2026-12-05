'use client';

import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { QuotaLine } from './QuotaLine';
import type { ReaderMe } from './types';

// 내 정보 (docs/검색.md 13b): 메일 · 가입한 때 · 남은 횟수, 로그아웃 · 탈퇴.
// 탈퇴는 메일 주소를 바로 지우고 모든 로그인을 끝낸다 (되돌릴 수 없음). 끝나면 첫 화면으로 바꿔치기
export function MePanel({ me }: { me: ReaderMe }) {
  const action = useAction();

  async function logout() {
    const reply = await action.run('logout', () => api<null>('POST', '/api/members/logout'));
    if (reply?.ok) location.replace('/search');
  }

  async function leave() {
    if (!window.confirm('탈퇴하면 메일 주소를 바로 지워요. 남은 횟수도 사라지고 되돌릴 수 없어요'))
      return;
    const reply = await action.run('leave', () => api<null>('DELETE', '/api/members/me'));
    if (reply?.ok) location.replace('/search');
  }

  return (
    <section className="panel-card member-card" aria-label="내 정보">
      <h1>내 정보</h1>
      <dl className="member-facts">
        <dt>메일</dt>
        <dd>{me.reader.email}</dd>
        <dt>가입</dt>
        <dd>
          {new Date(me.reader.joinedAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}
        </dd>
      </dl>
      <QuotaLine quota={me.quota} />
      {action.problem && <p className="error">{action.problem}</p>}
      <div className="member-actions">
        <button className="ghost" type="button" disabled={action.busy !== null} onClick={logout}>
          로그아웃
        </button>
        <button className="ghost" type="button" disabled={action.busy !== null} onClick={leave}>
          탈퇴
        </button>
      </div>
    </section>
  );
}
