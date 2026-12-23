'use client';

import { useState } from 'react';
import type { InviteCreated, InviteList } from '../../_account/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { useSessionFolders } from '../../_session/live';
import { when } from '../../_task/labels';
import { CopyButton } from '../../_ui/CopyButton';

/**
 * 초대 (O5a): 링크 하나로 한 사람, 7일. 링크는 만든 순간에만 보인다.
 * 첫 초대 앞에서는 무엇이 팀에게 보이게 되는지(세션 수 · 폴더)를 보이고 확인을 받는다
 */
export function InvitePanel() {
  const invites = useLiveValue(
    'invites',
    () => api<InviteList>('GET', '/api/members/invites'),
    null,
  );
  const [asking, setAsking] = useState(false);
  const [made, setMade] = useState<InviteCreated | null>(null);
  const acting = useAction();
  const busy = acting.busy !== null;
  const waiting = (invites.data?.invites ?? []).filter((i) => i.id !== made?.id);

  async function invite() {
    const reply = await acting.run(
      'invite',
      () => api<InviteCreated>('POST', '/api/members/invites', { confirmed: true }),
      { reload: invites.reload },
    );
    if (!reply?.ok) return;
    setAsking(false);
    setMade(reply.data);
  }

  const cancel = (id: string) =>
    acting.run(id, () => api('POST', `/api/members/invites/${id}/cancel`), {
      done: '초대를 취소했어요',
      reload: invites.reload,
    });

  return (
    <section className="panel" aria-label="초대">
      {made ? (
        <InviteLink invite={made} onClose={() => setMade(null)} />
      ) : asking ? (
        <FirstInvite busy={busy} onConfirm={invite} onCancel={() => setAsking(false)} />
      ) : (
        <div className="row invite-ask">
          <p className="note">초대 링크 하나로 한 사람이 들어와요. 7일 동안 쓸 수 있어요</p>
          <button
            type="button"
            className="cta small fit"
            disabled={busy || !invites.data}
            onClick={() => (invites.data?.first ? setAsking(true) : void invite())}
          >
            {acting.busy === 'invite' ? '만드는 중' : '팀원 초대'}
          </button>
        </div>
      )}
      {(invites.error ?? acting.problem) && (
        <p className="error">{invites.error ?? acting.problem}</p>
      )}
      {waiting.length > 0 && (
        <ul className="list" aria-label="보낸 초대">
          {waiting.map((i) => (
            <li key={i.id} className="row member-row">
              <span className="item-main">
                <b>기다리는 초대</b>
                <small>
                  {when(i.createdAt)}에 만듦 · {when(i.expiresAt)}까지
                </small>
              </span>
              <button
                type="button"
                className="ghost small"
                disabled={busy}
                onClick={() => void cancel(i.id)}
              >
                취소
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function InviteLink({ invite, onClose }: { invite: InviteCreated; onClose: () => void }) {
  const link = `${window.location.origin}/join/${invite.token}`;
  return (
    <div className="invite-made">
      <h2>초대 링크</h2>
      <p className="note">지금만 보여요. 초대할 사람에게 직접 보내 주세요</p>
      <p className="invite-link">{link}</p>
      <div className="row">
        <CopyButton text={link} label="링크 복사" className="cta small fit" />
        <button type="button" className="ghost small" onClick={onClose}>
          닫기
        </button>
      </div>
    </div>
  );
}

function FirstInvite({
  busy,
  onConfirm,
  onCancel,
}: {
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const folders = useSessionFolders();
  const seen = folders.data;
  return (
    <div className="invite-first">
      <h2>지금까지의 세션이 팀에게 보여요</h2>
      <p className="note">
        들어온 사람은 여기 모인 세션을 모두 읽고 그 사람의 Moda도 참고해요. 비밀번호와 토큰 모양의
        글자는 가려요
      </p>
      {folders.error && <p className="error">{folders.error}</p>}
      {!seen ? (
        !folders.error && <p className="label-mono loading">불러오는 중…</p>
      ) : seen.sessions === 0 ? (
        <p className="rows-empty">모인 세션 없음</p>
      ) : (
        <>
          <p>
            <b>세션 {seen.sessions.toLocaleString('ko-KR')}개</b>
          </p>
          <ul className="invite-folders" aria-label="세션이 있는 폴더">
            {seen.folders.map((f) => (
              <li key={f.cwd ?? ''}>
                <span>{f.cwd ?? '폴더 없음'}</span>
                <small>{f.sessions.toLocaleString('ko-KR')}</small>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="note">
        앞으로 모으지 않을 폴더는 Moida 앱의 세션 탭에서 정해요. 이미 모인 세션은 그대로 보여요
      </p>
      <div className="row">
        <button
          type="button"
          className="cta small fit"
          disabled={busy || !seen}
          onClick={onConfirm}
        >
          {busy ? '만드는 중' : '확인하고 초대'}
        </button>
        <button type="button" className="ghost small" disabled={busy} onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  );
}
