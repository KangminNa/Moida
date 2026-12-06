'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { ROOM_KIND_LABELS } from '../../../_workshop/labels';
import type { Room } from '../../../_workshop/types';

/** 메모 길이 (서버 Handoff.NOTE_MAX) */
const NOTE_MAX = 500;
/** 새 작업 이름 길이 (서버 Room의 RULES) */
const NAME_MAX = 60;

/** 보낼 것: 있는 작업에 넘기기(POST api/rooms/:id/handoffs) 또는 넘기며 새 작업 열기(POST api/rooms) */
export type HandoffBody =
  | { to: 'room'; requestId: string; itemVersionId: string; toRoomId: string; note: string | null }
  | {
      to: 'new';
      requestId: string;
      fromVersionId: string;
      kind: Room['kind'];
      name: string;
      handoffNote: string | null;
    };

// 다음 작업으로 넘기기 (H, docs/작업장.md 18.4): 버전 하나 → 같은 프로젝트의 작업 고르기 또는 새 작업 열기 + 메모.
// 받은 작업은 읽기만 한다. 보낼 본문만 만들고 저장은 패널이 한다
export function HandoffForm({
  versions,
  rooms,
  kinds,
  busy,
  problem,
  onSubmit,
}: {
  /** 넘길 버전 (결과물마다 마지막 버전 먼저) */
  versions: readonly { id: string; label: string }[];
  /** 받을 수 있는 작업 (같은 프로젝트, 보관하지 않은 것, 이 작업 빼고) */
  rooms: readonly { id: string; name: string; kind: Room['kind'] }[];
  /** 새로 열 수 있는 종류 (코드는 저장소 프로젝트만) */
  kinds: readonly Room['kind'][];
  busy: boolean;
  problem: string | null;
  onSubmit: (body: HandoffBody) => Promise<boolean>;
}) {
  const id = useId();
  const [versionId, setVersionId] = useState(versions[0]?.id ?? '');
  const [target, setTarget] = useState(rooms[0]?.id ?? 'new');
  const [kind, setKind] = useState<Room['kind']>(kinds[0] ?? 'design');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const requestId = useRef<string | null>(null);

  function edit(apply: () => void) {
    requestId.current = null;
    apply();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const memo = note.trim() || null;
    const done = await onSubmit(
      target === 'new'
        ? {
            to: 'new',
            requestId: requestId.current,
            fromVersionId: versionId,
            kind,
            name: name.trim(),
            handoffNote: memo,
          }
        : {
            to: 'room',
            requestId: requestId.current,
            itemVersionId: versionId,
            toRoomId: target,
            note: memo,
          },
    );
    if (done) {
      requestId.current = null;
      setNote('');
      setName('');
    }
  }

  if (versions.length === 0) return <p className="rows-empty">넘길 버전이 아직 없어요</p>;
  return (
    <form className="panel stack" onSubmit={submit} aria-label="다음 작업으로 넘기기">
      <b>다음 작업으로 넘기기</b>
      <div className="field">
        <label htmlFor={`${id}-version`}>버전</label>
        <select
          id={`${id}-version`}
          className="input"
          value={versionId}
          onChange={(e) => edit(() => setVersionId(e.target.value))}
        >
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-to`}>받을 작업</label>
        <select
          id={`${id}-to`}
          className="input"
          value={target}
          onChange={(e) => edit(() => setTarget(e.target.value))}
        >
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({ROOM_KIND_LABELS[r.kind]})
            </option>
          ))}
          <option value="new">새 작업 열기</option>
        </select>
      </div>
      {target === 'new' && (
        <div className="row">
          <select
            className="input"
            aria-label="새 작업 종류"
            value={kind}
            onChange={(e) => edit(() => setKind(e.target.value as Room['kind']))}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {ROOM_KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <input
            className="input"
            aria-label="새 작업 이름"
            placeholder="작업 이름"
            value={name}
            required
            maxLength={NAME_MAX}
            onChange={(e) => edit(() => setName(e.target.value))}
          />
        </div>
      )}
      <div className="field">
        <label htmlFor={`${id}-note`}>메모 ({NOTE_MAX}자까지, 선택)</label>
        <textarea
          id={`${id}-note`}
          className="input"
          rows={2}
          maxLength={NOTE_MAX}
          value={note}
          onChange={(e) => edit(() => setNote(e.target.value))}
        />
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta small" disabled={busy}>
          {busy ? '넘기는 중' : target === 'new' ? '열면서 넘기기' : '넘기기'}
        </button>
      </div>
    </form>
  );
}
