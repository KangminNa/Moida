'use client';

import { useRouter } from 'next/navigation';
import { useAction } from '../_lib/use-action';
import { memberApi } from './member-api';
import type { MemberSelf } from './types';

// 이 앱의 소식 메일 받기 (2026-12-01, 앱 소식 메일): 앱이 구독자 모두에게 보내는 소식(예: 매일 아침 새 글 요약)을 메일로.
// 기본은 꺼짐. 보낼 때마다 관리자가 승인하고, 앱마다 하루 몇 통까지만 간다. 메일마다 있는 "그만 받기" 링크와 같다
export function AppNewsMail({
  csrf,
  member,
  email,
}: {
  csrf: string | null;
  member: MemberSelf;
  email: string | null;
}) {
  const router = useRouter();
  const saving = useAction();
  if (!email) return null;

  async function toggle() {
    await saving.run(
      'app-news',
      () => memberApi(csrf, 'POST', 'me/app-news', { on: !member.appNewsMail }),
      { reload: () => router.refresh() },
    );
  }

  return (
    <section className="member-form" aria-label="이 앱 소식 메일">
      <label className="member-check">
        <input
          type="checkbox"
          checked={member.appNewsMail}
          disabled={saving.busy !== null}
          onChange={toggle}
        />
        <span>
          (선택) 이 앱의 소식 메일 받기
          <small className="member-hint">
            새 글 요약 같은 이 앱의 소식이에요. 하루 몇 통까지만, 관리자가 확인한 메일만 가요. 받는
            곳: {email}
          </small>
        </span>
      </label>
      {saving.problem && <p className="error">{saving.problem}</p>}
    </section>
  );
}
