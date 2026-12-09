'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { CopyButton } from '../../../_ui/CopyButton';
import { usePenpotPeople } from '../../../_workshop/live';
import type { PenpotInvite, PenpotPeople, Room } from '../../../_workshop/types';
import { type PenpotInviteBody, PenpotInviteForm } from './PenpotInviteForm';
import { PENPOT_ROLE_LABELS, type PenpotRole } from './penpot-roles';

type Person = PenpotPeople['members'][number] | PenpotPeople['invites'][number];

// Penpot 사람 칸 (docs/작업장.md 20장, 2026-12-09): 디자인 작업의 Penpot 팀에 사람을 직접 둔다.
// 원본은 Penpot이고 사람은 Penpot 자체 계정으로 들어온다. 초대하면 받기 링크가 나와 직접 건넨다 (Penpot의 메일이 없어도).
// Moda 에이전트와 팀 주인은 바꾸지 못한다
export function PenpotPeoplePanel({ room }: { room: Room }) {
  const people = usePenpotPeople(room.id);
  const invite = useAction();
  const change = useAction();
  const [sent, setSent] = useState<PenpotInvite | null>(null);
  const base = `/api/rooms/${room.id}/penpot`;

  async function send(body: PenpotInviteBody): Promise<boolean> {
    const reply = await invite.run(
      'invite',
      () => api<PenpotInvite>('POST', `${base}/invites`, body),
      {
        done: '초대',
        reload: people.reload,
      },
    );
    if (reply?.ok) setSent(reply.data);
    return !!reply?.ok;
  }

  function setRole(person: Person, role: PenpotRole) {
    void change.run(
      `role:${person.email}`,
      () => api('PATCH', `${base}/people`, { email: person.email, role }),
      { done: '역할 바꿈', reload: people.reload },
    );
  }

  function remove(person: Person, member: boolean) {
    const what = member
      ? `${person.email}을 Penpot 팀에서 뺄까요? 이 작업의 Penpot 파일에 더는 닿지 못해요. 다시 초대할 수 있어요`
      : `${person.email}의 초대를 거둘까요? 보낸 링크가 더는 열리지 않아요`;
    if (!window.confirm(what)) return;
    void change.run(
      `remove:${person.email}`,
      () => api('DELETE', `${base}/people?email=${encodeURIComponent(person.email)}`),
      { done: member ? '팀에서 뺌' : '초대 거둠', reload: people.reload },
    );
  }

  const d = people.data;
  return (
    <section className="panel" aria-label="Penpot 사람">
      <p className="note">
        Penpot 자체 계정으로 들어와요. 초대 링크를 그 사람에게 직접 건네요. 보관해도 팀은 그대로예요
      </p>
      {!room.archived && (
        <PenpotInviteForm busy={invite.busy !== null} problem={invite.problem} onSubmit={send} />
      )}
      {sent && (
        <div className="row">
          <span>
            {sent.email} 초대 링크 ({PENPOT_ROLE_LABELS[sent.role]})
          </span>
          <CopyButton text={sent.link} label="링크 복사" />
        </div>
      )}
      {change.problem && <p className="error">{change.problem}</p>}
      {people.error && <p className="error">{people.error}</p>}
      {!d ? (
        !people.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <ul className="list">
          {d.members.map((p) => (
            <PersonRow
              key={`m:${p.email}`}
              person={p}
              label={p.name || p.email}
              busy={change.busy !== null || room.archived}
              onRole={(role) => setRole(p, role)}
              onRemove={() => remove(p, true)}
            />
          ))}
          {d.invites.map((p) => (
            <PersonRow
              key={`i:${p.email}`}
              person={p}
              label={`${p.email} · ${p.expired ? '초대 끝남' : '초대 보냄'}`}
              busy={change.busy !== null || room.archived}
              onRole={(role) => setRole(p, role)}
              onRemove={() => remove(p, false)}
            />
          ))}
          {d.members.length + d.invites.length === 0 && (
            <li className="rows-empty">아무도 없어요</li>
          )}
        </ul>
      )}
    </section>
  );
}

function PersonRow({
  person,
  label,
  busy,
  onRole,
  onRemove,
}: {
  person: Person;
  label: string;
  busy: boolean;
  onRole: (role: PenpotRole) => void;
  onRemove: () => void;
}) {
  const fixed = person.moda || person.owner;
  const role = PENPOT_ROLE_LABELS[person.role] ?? person.role;
  return (
    <li className="row">
      <span>
        {label}
        {person.moda && <span className="pill">Moda 에이전트</span>}
      </span>
      {fixed || (person.role !== 'viewer' && person.role !== 'editor') ? (
        <span className="pill">{role}</span>
      ) : (
        <select
          className="input"
          aria-label={`${person.email}의 역할`}
          value={person.role}
          disabled={busy}
          onChange={(e) => onRole(e.target.value === 'viewer' ? 'viewer' : 'editor')}
        >
          <option value="editor">{PENPOT_ROLE_LABELS.editor}</option>
          <option value="viewer">{PENPOT_ROLE_LABELS.viewer}</option>
        </select>
      )}
      {!fixed && (
        <button type="button" className="ghost small" disabled={busy} onClick={onRemove}>
          {'expired' in person ? '초대 거두기' : '연결 해제'}
        </button>
      )}
    </li>
  );
}
