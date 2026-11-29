'use client';

import { useRouter } from 'next/navigation';
import { useAction } from '../_lib/use-action';
import { memberApi } from './member-api';
import type { MemberSelf } from './types';

// 이 앱의 알림 메일 받기 (2026-11-29, 회원 한 사람 알림 메일): 앱이 나에게 보내는 알림(예: 예약 확인 · 내 글의 답)을 메일로.
// 기본은 꺼짐. 관리자가 이 앱의 알림 메일을 켰을 때만 오고, 하루 5개까지 · 10분 안의 알림은 한 통으로 온다.
// 메일마다 있는 "알림 메일 그만 받기" 링크와 같다
export function NotifyMail({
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
      'notify',
      () => memberApi(csrf, 'POST', 'me/notify', { on: !member.notifyMail }),
      {
        reload: () => router.refresh(),
      },
    );
  }

  return (
    <section className="member-form" aria-label="알림 메일">
      <label className="member-check">
        <input
          type="checkbox"
          checked={member.notifyMail}
          disabled={saving.busy !== null}
          onChange={toggle}
        />
        <span>
          (선택) 이 앱의 알림 메일 받기
          <small className="member-hint">
            이 앱이 나에게 보내는 알림이에요. 하루 5개까지, 광고는 보내지 않아요. 받는 곳: {email}
          </small>
        </span>
      </label>
      {saving.problem && <p className="error">{saving.problem}</p>}
    </section>
  );
}
