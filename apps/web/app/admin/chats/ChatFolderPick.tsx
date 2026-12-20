'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useHubFolders } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { Chat } from '../../_task/types';
import { HUBS_HREF } from '../menu';

/** 고르기의 특별한 값 (폴더 경로는 늘 /로 시작해 겹치지 않는다) */
const NONE = '';
const OTHER = 'other';

/** 경로의 마지막 이름 (세션 줄 · 칩에 보인다) */
export function folderName(path: string | null): string | null {
  if (!path) return null;
  return path.split('/').filter(Boolean).pop() ?? path;
}

/**
 * 작업 폴더 (L1 2026-12-20, docs/허브.md 5k): 컴퓨터를 고른 대화에서 그 컴퓨터의 폴더 하나를 고른다.
 * 그 컴퓨터의 Moda가 그 폴더에서 바로 일한다 (복사하지 않는다). 사람이 그 폴더에 파일 쓰기 권한을 줘야 고를 수 있다.
 * 목록: 최근 쓴 폴더 → 받은 파일 권한 → "다른 폴더…"(경로 적기)
 */
export function ChatFolderPick({
  chat,
  onChanged,
}: {
  chat: Pick<Chat, 'id' | 'version' | 'targetHubId' | 'workDir'>;
  onChanged: () => unknown;
}) {
  const hubId = chat.targetHubId;
  if (!hubId) return null;
  return <FolderSelect hubId={hubId} chat={chat} onChanged={onChanged} />;
}

function FolderSelect({
  hubId,
  chat,
  onChanged,
}: {
  hubId: string;
  chat: Pick<Chat, 'id' | 'version' | 'workDir'>;
  onChanged: () => unknown;
}) {
  const acting = useAction();
  const list = useHubFolders(hubId).data;
  const [typing, setTyping] = useState<string | null>(null);
  const folders = list?.folders ?? [];
  const writable = folders.filter((f) => f.granted === 'write');
  const canPick = writable.length > 0 || list?.anyWrite === true;

  const save = (workDir: string | null) =>
    acting.run(
      'folder',
      () => api('PATCH', `/api/chats/${chat.id}`, { version: chat.version, workDir }),
      {
        done: workDir ? `${folderName(workDir)} 폴더에서 해요` : '폴더를 뺐어요',
        reload: () => {
          setTyping(null);
          return onChanged();
        },
        conflict: '그사이 바뀐 대화예요. 최신 내용을 다시 읽었어요',
      },
    );

  if (list && !canPick && !chat.workDir)
    return (
      <small className="note">
        파일 쓰기 권한이 없어요 · <Link href={`${HUBS_HREF}?hub=${hubId}`}>권한 주기</Link>
      </small>
    );

  if (typing !== null)
    return (
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (typing.trim()) void save(typing.trim());
        }}
      >
        <input
          className="input"
          aria-label="작업 폴더 경로"
          placeholder="/Users/me/code/app"
          maxLength={500}
          // biome-ignore lint/a11y/noAutofocus: "다른 폴더…"를 고른 바로 그 칸
          autoFocus
          value={typing}
          onChange={(e) => setTyping(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setTyping(null)}
        />
        <button type="submit" className="ghost small" disabled={acting.busy !== null}>
          고르기
        </button>
        {acting.problem && <small className="error">{acting.problem}</small>}
      </form>
    );

  const known = folders.some((f) => f.path === chat.workDir);
  const pick = (value: string) => {
    if (value === OTHER) setTyping(chat.workDir ?? '');
    else void save(value === NONE ? null : value);
  };
  const recent = folders.filter((f) => f.recentAt !== null);
  const granted = folders.filter((f) => f.recentAt === null);
  return (
    <>
      <select
        className="pick"
        aria-label="작업 폴더"
        title={chat.workDir ?? '그 컴퓨터의 폴더에서 바로 일해요'}
        value={chat.workDir ?? NONE}
        disabled={acting.busy !== null}
        onChange={(e) => pick(e.target.value)}
      >
        <option value={NONE}>폴더 없음</option>
        {recent.length > 0 && (
          <optgroup label="최근">
            {recent.map((f) => (
              <option key={f.path} value={f.path} disabled={f.granted !== 'write'}>
                {f.name}
              </option>
            ))}
          </optgroup>
        )}
        {granted.length > 0 && (
          <optgroup label="권한 준 폴더">
            {granted.map((f) => (
              <option key={f.path} value={f.path} disabled={f.granted !== 'write'}>
                {f.granted === 'write' ? f.name : `${f.name} · 읽기만`}
              </option>
            ))}
          </optgroup>
        )}
        {chat.workDir && !known && <option value={chat.workDir}>{folderName(chat.workDir)}</option>}
        <option value={OTHER}>다른 폴더…</option>
      </select>
      {acting.problem && <small className="error">{acting.problem}</small>}
    </>
  );
}
