'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type { AppMail, Approval } from './types';

/** 앱 소식 메일 보내기 (2026-12-01, email 패키지의 결재 동작) */
export const SEND_APP_MAIL = 'email.app.send';

/**
 * 앱 소식 메일 (2026-12-01): 승인하면 그 앱의 구독자와 소식 받기를 켠 회원에게 이 메일이 나간다
 * (같은 주소는 한 통, 연결한 글이 있으면 모두 공개된 뒤, 보내지 않는 시간대면 그 뒤에).
 * 받는 사람 목록의 메일(listId)이면 관리자가 넣고 받기를 확인한 사람에게 나간다 (같은 결재 동작)
 */
export function AppMailTarget({ approval }: { approval: Approval }) {
  const { id } = approval.target;
  const { data: mail, error } = useLiveValue(
    `app-mail:${id}`,
    () => api<AppMail>('GET', `/api/p/email/app-sends/${id}`),
    [],
  );

  if (error) return <p className="error">{error}</p>;
  if (!mail) return <p className="label-mono loading">불러오는 중…</p>;
  const list = mail.listId !== null;
  return (
    <section className="preview" aria-label={list ? '받는 사람 목록 메일' : '앱 소식 메일'}>
      <b>{mail.subject}</b>
      {mail.status !== 'draft' && (
        <p className="warn">이미 보냈거나 취소한 메일이에요. 승인해도 다시 나가지 않아요</p>
      )}
      <dl className="kv">
        <dt>{list ? '목록' : '앱'}</dt>
        <dd>{mail.appName}</dd>
        <dt>받는 사람</dt>
        <dd>
          {list
            ? `받기를 확인한 ${mail.recipients}명 (관리자가 일 › 메일 구독에서 넣은 사람)`
            : `구독자 · 소식 받기를 켠 회원 ${mail.recipients}명 (같은 주소는 한 통)`}
        </dd>
        {mail.posts.length > 0 && (
          <>
            <dt>기다리는 글</dt>
            <dd>
              연결한 글 {mail.posts.length}개가 모두 공개된 뒤에 나가요 (24시간이 지나면 취소)
            </dd>
          </>
        )}
      </dl>
      <iframe
        className="mail-frame"
        title="보낼 메일"
        srcDoc={mail.html}
        sandbox=""
        referrerPolicy="no-referrer"
      />
      <small>받는 사람에게 이 모양으로 가요. 그만 받기 링크는 받는 사람마다 달라요</small>
    </section>
  );
}
