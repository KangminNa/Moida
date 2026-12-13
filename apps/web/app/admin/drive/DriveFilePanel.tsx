'use client';

import { useRef } from 'react';
import { useDriveFile } from '../../_drive/live';
import { ago } from '../../_lib/time-ago';
import { bytes } from '../../_task/labels';
import { NewTabLink } from '../../_ui/NewTabLink';
import { DriveDocPanel } from './DriveDocPanel';
import { contentHref } from './DriveRows';
import { DriveSharePanel } from './DriveSharePanel';
import { useDriveUpload } from './drive-upload';

/** 버전을 만든 쪽 */
const MADE_BY: Record<string, string> = { owner: '관리자', moda: 'Moda 에이전트' };

// 파일 하나 (D1): 모든 버전(새것부터)과 버전마다 받기, 새 버전 올리기. 버전은 추가만 하고 앞 버전은 남는다.
// 문서(D2)는 올리기 대신 편집기와 버전 저장, 버전마다 바꾼 것 · .md 받기. Moda가 만든 문서(D4)는 그렇게 적는다
export function DriveFilePanel({
  id,
  fileMax,
  reload,
  onClose,
}: {
  id: string;
  fileMax: number | null;
  reload: () => unknown;
  onClose: () => void;
}) {
  const detail = useDriveFile(id);
  const uploads = useDriveUpload(fileMax, () => Promise.all([detail.reload(), reload()]));
  const picker = useRef<HTMLInputElement>(null);
  const file = detail.data?.file ?? null;
  const isDoc = file?.kind === 'doc';

  return (
    <section className="drive-main panel" aria-label="파일">
      <header className="page-head">
        <h1>{file?.name ?? '파일'}</h1>
        <div className="row">
          {file?.canInline && (
            <NewTabLink className="ghost small" href={contentHref(id, undefined, true)}>
              열기
            </NewTabLink>
          )}
          <button
            type="button"
            className="cta small"
            hidden={isDoc}
            disabled={!file || uploads.busy !== null}
            onClick={() => picker.current?.click()}
          >
            {uploads.busy ? '올리는 중' : '새 버전 올리기'}
          </button>
          <input
            ref={picker}
            type="file"
            hidden
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              if (file && picked) void uploads.revise(file, picked);
            }}
          />
          <button type="button" className="ghost small" onClick={onClose}>
            닫기
          </button>
        </div>
      </header>
      {uploads.problem && <p className="error">{uploads.problem}</p>}
      {detail.status === 404 ? (
        <p className="rows-empty">없는 파일이에요</p>
      ) : detail.error ? (
        <p className="error">{detail.error}</p>
      ) : !detail.data ? (
        <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <>
          {isDoc && <DriveDocPanel id={id} reload={reload} onClose={onClose} />}
          <p className="note">
            {isDoc ? '문서' : detail.data.file.mime} · 버전 {detail.data.file.revision}개 · 앞
            버전도 받을 수 있어요
            {detail.data.revisions.at(-1)?.madeBy === 'moda' && ' · Moda 에이전트가 만든 문서'}
          </p>
          <ul className="list" aria-label="버전">
            {detail.data.revisions.map((r) => (
              <li key={r.revision} className="list-cell drive-row">
                <div className="item-main">
                  <b>
                    버전 {r.revision}
                    {r.note ? ` · ${r.note}` : ''}
                  </b>
                  <small>
                    {r.name} · {bytes(r.size)} · {MADE_BY[r.madeBy] ?? r.madeBy} ·{' '}
                    {ago(r.createdAt)}
                  </small>
                </div>
                <a className="ghost small" href={contentHref(id, r.revision)} download>
                  받기
                </a>
              </li>
            ))}
          </ul>
          <DriveSharePanel fileId={id} revisions={detail.data.revisions.map((r) => r.revision)} />
        </>
      )}
    </section>
  );
}
