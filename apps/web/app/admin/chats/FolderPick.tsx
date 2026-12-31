'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useHubFolders } from '../../_hub/live';
import { HUBS_HREF } from '../menu';
import { folderName } from './work-rail';

/** 고르기의 특별한 값 (폴더 경로는 늘 /로 시작해 겹치지 않는다) */
const NONE = '';
const OTHER = 'other';

/**
 * 그 컴퓨터의 폴더 고르기: 최근 쓴 폴더 → 받은 파일 권한 → "다른 폴더…"(경로 적기).
 * 사람이 그 폴더에 파일 쓰기 권한을 줘야 고를 수 있다. 대화 입력 칸과 새 세션이 함께 쓴다
 */
export function FolderPick({
  hubId,
  repo = null,
  value,
  busy = false,
  problem = null,
  none = '폴더 없음',
  onPick,
}: {
  hubId: string;
  /** 이 저장소의 폴더를 먼저 보인다 (이어받기 O5c) */
  repo?: string | null;
  value: string | null;
  busy?: boolean;
  problem?: string | null;
  /** 고르지 않았을 때의 글 */
  none?: string;
  /** 고른 폴더 (null이면 폴더 없음). false면 받지 않았다: 적던 경로를 그대로 둔다 */
  onPick: (path: string | null) => boolean | Promise<boolean>;
}) {
  const list = useHubFolders(hubId, repo).data;
  const [typing, setTyping] = useState<string | null>(null);
  const folders = list?.folders ?? [];
  const writable = folders.filter((f) => f.granted === 'write');
  const canPick = writable.length > 0 || list?.anyWrite === true;

  const save = async (path: string | null) => {
    if (await onPick(path)) setTyping(null);
  };

  if (list && !canPick && !value)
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
        <button type="submit" className="ghost small" disabled={busy}>
          고르기
        </button>
        {problem && <small className="error">{problem}</small>}
      </form>
    );

  const known = folders.some((f) => f.path === value);
  const pick = (choice: string) => {
    if (choice === OTHER) setTyping(value ?? '');
    else void save(choice === NONE ? null : choice);
  };
  const same = folders.filter((f) => f.same === true);
  const recent = folders.filter((f) => f.same !== true && f.recentAt !== null);
  const granted = folders.filter((f) => f.same !== true && f.recentAt === null);
  return (
    <>
      <select
        className="pick"
        aria-label="작업 폴더"
        title={value ?? '그 컴퓨터의 폴더에서 바로 일해요'}
        value={value ?? NONE}
        disabled={busy}
        onChange={(e) => pick(e.target.value)}
      >
        <option value={NONE}>{none}</option>
        {same.length > 0 && (
          <optgroup label="같은 저장소">
            {same.map((f) => (
              <option key={f.path} value={f.path} disabled={f.granted !== 'write'}>
                {f.granted === 'write' ? f.name : `${f.name} · 읽기만`}
              </option>
            ))}
          </optgroup>
        )}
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
        {value && !known && <option value={value}>{folderName(value)}</option>}
        <option value={OTHER}>다른 폴더…</option>
      </select>
      {problem && <small className="error">{problem}</small>}
    </>
  );
}
