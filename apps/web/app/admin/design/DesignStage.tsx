'use client';

import { useEffect, useState } from 'react';
import { api } from '../../_lib/client-api';
import type { DesignFile } from '../../_workshop/types';

// Penpot 화면의 가운데 (콘솔 U4c): 고른 파일의 Penpot 편집기. 여는 길(GET api/design-files/:id/open)은 팀을 맞춘 뒤에만 열려서
// 처음에 그 작업의 맞추기(POST …/penpot/sync, 두 번 불려도 같다)를 한 번 부른다. 본 파일 · AI 사본을 위 단추로 바꾼다.
// Penpot이 다른 사이트라 틀 안에서 로그인이 막힐 수 있다: 늘 "Penpot에서 열기 ↗"(새 탭)를 함께 둔다.
// 틀이 막힌 것(X-Frame-Options)은 다른 출처라 알아낼 길이 없어 아래에 한 줄 안내를 늘 둔다 (2026-12-08)
// 연결하지 않았거나 Penpot에 파일이 없으면 마지막 썸네일만
export function DesignStage({
  file,
  connected,
  startCopy,
}: {
  file: DesignFile;
  connected: boolean;
  startCopy: boolean;
}) {
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [copy, setCopy] = useState(startCopy && file.hasAiCopy);
  const live = connected && file.hasFile;

  useEffect(() => {
    if (!live) return;
    let gone = false;
    void api('POST', `/api/rooms/${file.roomId}/penpot/sync`).then((reply) => {
      if (gone) return;
      if (reply.ok) setReady(true);
      else setProblem(reply.error.message);
    });
    return () => {
      gone = true;
    };
  }, [live, file.roomId]);

  const src = `/api/design-files/${file.itemId}/open${copy ? '?copy=1' : ''}`;
  return (
    <>
      <div className="design-bar">
        <b className="clamp-1">{file.title}</b>
        <span className="design-file-room clamp-1">{file.roomName}</span>
        {file.hasAiCopy && (
          <span className="design-which" title="열 파일">
            <button
              type="button"
              className="chip"
              aria-pressed={!copy}
              onClick={() => setCopy(false)}
            >
              본 파일
            </button>
            <button
              type="button"
              className="chip"
              aria-pressed={copy}
              onClick={() => setCopy(true)}
            >
              AI 사본
            </button>
          </span>
        )}
        {live && (
          <a className="ghost small" href={src} target="_blank" rel="noopener noreferrer">
            Penpot에서 열기 ↗
          </a>
        )}
      </div>
      {live && ready ? (
        <>
          <iframe
            key={src}
            className="design-frame"
            src={src}
            title={`Penpot · ${file.title}`}
            allow="clipboard-read; clipboard-write"
          />
          <p className="design-hint">
            빈 화면이면 Penpot이 틀을 막은 상태예요 (README의 Penpot Caddy 설정).{' '}
            <a href={src} target="_blank" rel="noopener noreferrer">
              새 탭에서 열기 ↗
            </a>
          </p>
        </>
      ) : (
        <div className="design-still">
          {file.thumbVersionId && (
            <img src={`/api/room-versions/${file.thumbVersionId}/file`} alt={file.title} />
          )}
          <p className="note">
            {!connected
              ? 'Penpot을 연결하면 여기서 편집해요 (설정 › Penpot)'
              : !file.hasFile
                ? 'Penpot에 파일이 없어요'
                : problem
                  ? `Penpot을 맞추지 못했어요: ${problem}`
                  : 'Penpot 맞추는 중…'}
          </p>
        </div>
      )}
    </>
  );
}
