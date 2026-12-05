'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { when } from '../../../_task/labels';
import { CopyButton } from '../../../_ui/CopyButton';
import { ROLE_LABELS, ROLES } from '../../../_workshop/labels';
import type { InviteSent, JoinLinkOpened, Role, Room, RoomDetail } from '../../../_workshop/types';

// 초대 · 참여 링크 (docs/작업장.md 5장, W-D11): 초대는 그 주소의 회원만 7일 안에 한 번 받고, 받으면 바로 참여(보낸 것이 승인).
// 참여 링크는 30일, 작업마다 살아 있는 것 하나이고 링크로 들어온 사람은 승인해야 참여한다.
// 링크의 원문은 만든 응답에 한 번만 온다: 이 화면에서 복사해 두지 않으면 다시 볼 수 없다 (끄고 새로 만든다)
export function InviteBox({
  room,
  joinLink,
  reload,
}: {
  room: Room;
  joinLink: RoomDetail['joinLink'];
  reload: () => unknown;
}) {
  const id = useId();
  const invite = useAction();
  const link = useAction();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('comment');
  const [linkRole, setLinkRole] = useState<Role>('view');
  const [sent, setSent] = useState<InviteSent | null>(null);
  const [opened, setOpened] = useState<JoinLinkOpened | null>(null);
  const requestId = useRef<string | null>(null);

  async function send(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const rid = requestId.current;
    const reply = await invite.run(
      'invite',
      () =>
        api<InviteSent>('POST', '/api/grants', {
          requestId: rid,
          roomId: room.id,
          email: email.trim(),
          role,
        }),
      { done: (d) => (d.mailed ? '초대 메일 보냄' : '초대 만듦'), reload },
    );
    if (!reply?.ok) return;
    requestId.current = null;
    setSent(reply.data);
    setEmail('');
  }

  async function openLink() {
    const reply = await link.run(
      'open',
      () => api<JoinLinkOpened>('POST', '/api/join-links', { roomId: room.id, role: linkRole }),
      { done: '참여 링크 만듦', reload },
    );
    if (reply?.ok) setOpened(reply.data);
  }

  function closeLink(linkId: string) {
    if (!window.confirm('참여 링크를 끌까요? 받은 사람이 더는 참여를 청할 수 없어요')) return;
    void link.run('close', () => api('DELETE', `/api/join-links/${linkId}`), {
      done: '참여 링크 끔',
      reload,
    });
    setOpened(null);
  }

  return (
    <>
      <form className="panel stack" onSubmit={send} aria-label="초대">
        <b>초대</b>
        <div className="row">
          <input
            className="input"
            type="email"
            required
            value={email}
            placeholder="메일 주소"
            aria-label="메일 주소"
            onChange={(e) => {
              requestId.current = null;
              setEmail(e.target.value);
            }}
          />
          <select
            className="input"
            aria-label="권한"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="cta small"
            disabled={invite.busy !== null || !email.trim()}
          >
            {invite.busy ? '보내는 중' : '초대'}
          </button>
        </div>
        {invite.problem && <p className="error">{invite.problem}</p>}
        {sent && (
          <div className="row">
            <small className="note">
              {sent.mailed ? `${sent.grant.email}에 메일을 보냈어요.` : '메일을 보내지 못했어요.'}{' '}
              링크는 7일, 이번만 보여요
            </small>
            <CopyButton text={sent.link} label="초대 링크 복사" />
          </div>
        )}
      </form>
      <section className="panel stack" aria-label="참여 링크">
        <b>참여 링크</b>
        {joinLink ? (
          <>
            <small className="note">
              {ROLE_LABELS[joinLink.role]} 권한 · {when(joinLink.expiresAt)}까지 · 들어온 사람은
              승인해야 참여해요
            </small>
            <div className="row">
              {opened?.id === joinLink.id && <CopyButton text={opened.link} label="링크 복사" />}
              <button
                type="button"
                className="ghost"
                disabled={link.busy !== null}
                onClick={() => closeLink(joinLink.id)}
              >
                링크 끄기
              </button>
            </div>
          </>
        ) : (
          <div className="row">
            <label htmlFor={`${id}-role`} className="note">
              권한
            </label>
            <select
              id={`${id}-role`}
              className="input"
              value={linkRole}
              onChange={(e) => setLinkRole(e.target.value as Role)}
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
              disabled={link.busy !== null}
              onClick={openLink}
            >
              링크 만들기
            </button>
          </div>
        )}
        {link.problem && <p className="error">{link.problem}</p>}
      </section>
    </>
  );
}
