'use client';

import { useRef, useState } from 'react';
import type { FileShare, FileShareList } from '../../_drive/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { when } from '../../_task/labels';
import { CopyButton } from '../../_ui/CopyButton';
import { NewTabLink } from '../../_ui/NewTabLink';

/** 고를 수 있는 기간 (서버의 FileShare.DAYS). 처음 값은 7일 */
const DAYS: readonly [number, string][] = [
  [1, '1일'],
  [7, '7일'],
  [30, '30일'],
];

// 파일 공유 링크 (2026-12-13): 파일의 버전 하나를 로그인 없이 볼 수 있는 링크로 기간을 정해 연다. 끄면 바로 닫힌다.
// 버전은 만든 때의 것으로 고정된다: 뒤에 올라온 버전은 "새 버전 있음"으로 알리고, 내보내려면 링크를 새로 만든다.
// 링크는 서버가 읽을 때마다 같은 주소로 다시 만들어 주므로 언제든 다시 복사할 수 있다
export function DriveSharePanel({ fileId, revisions }: { fileId: string; revisions: number[] }) {
  const path = `/api/drive/shares?fileId=${fileId}`;
  // 새 버전이 올라오면 "새 버전 있음"을 다시 그린다
  const list = useLiveValue(path, () => api<FileShareList>('GET', path), ['drive.file.changed']);
  const action = useAction();
  const [days, setDays] = useState(7);
  /** 고른 버전 (0 = 지금 버전) */
  const [revision, setRevision] = useState(0);
  /** 만들기의 requestId: 응답을 못 받아 다시 눌러도 링크 하나 */
  const requestId = useRef(crypto.randomUUID());
  const shares = list.data?.shares ?? [];
  const busy = action.busy !== null;

  async function create() {
    const reply = await action.run(
      'create',
      () =>
        api<FileShare>('POST', '/api/drive/shares', {
          requestId: requestId.current,
          fileId,
          days,
          ...(revision > 0 ? { revision } : {}),
        }),
      { done: '공유 링크를 만들었어요', reload: list.reload },
    );
    if (reply?.ok) requestId.current = crypto.randomUUID();
  }

  const end = (share: FileShare) => {
    if (!window.confirm('공유를 끌까요? 이 링크는 다시 켤 수 없어요. 새로 만들면 주소가 달라져요'))
      return;
    void action.run(share.id, () => api<FileShare>('POST', `/api/drive/shares/${share.id}/end`), {
      done: '공유를 껐어요',
      reload: list.reload,
    });
  };

  return (
    <section className="drive-share" aria-label="공유 링크">
      <h2>공유</h2>
      <p className="note">
        링크를 아는 누구나 로그인 없이 열 수 있음. 고른 버전만 보이고, 끄면 바로 닫힘
      </p>
      <div className="row">
        <select
          className="input"
          aria-label="공유할 버전"
          value={revision}
          onChange={(e) => setRevision(Number(e.target.value))}
        >
          <option value={0}>지금 버전</option>
          {revisions.map((n) => (
            <option key={n} value={n}>
              버전 {n}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="공유 기간"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {DAYS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button type="button" className="cta small" disabled={busy} onClick={create}>
          {action.busy === 'create' ? '만드는 중' : '링크 만들기'}
        </button>
      </div>
      {(action.problem ?? list.error) && <p className="error">{action.problem ?? list.error}</p>}
      {shares.length > 0 && (
        <ul className="list" aria-label="공유 중인 링크">
          {shares.map((s) => (
            <li key={s.id} className="list-cell drive-row">
              <div className="item-main">
                <b>
                  버전 {s.revision}
                  {s.latestRevision > s.revision && ' · 새 버전 있음'}
                </b>
                <small>
                  <NewTabLink href={s.path}>링크 열기</NewTabLink> · {when(s.expiresAt)}까지
                </small>
              </div>
              <div className="row">
                <CopyButton text={() => `${location.origin}${s.path}`} />
                <button
                  type="button"
                  className="ghost small"
                  disabled={busy}
                  onClick={() => end(s)}
                >
                  끄기
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
