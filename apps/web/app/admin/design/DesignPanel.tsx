'use client';

import { useEffect, useState } from 'react';
import { Icon } from '../../_ui/Icon';
import { useDesignFiles } from '../../_workshop/live';
import type { DesignFile } from '../../_workshop/types';
import type { ChatMessageBody } from '../chats/ChatForm';
import { ModaThread } from '../chats/ModaThread';
import { DesignStage } from './DesignStage';

/** Penpot 화면 (콘솔 U4c) */
const HREF = '/admin/design';

// Penpot 화면 (콘솔 U4c 2026-12-07, docs/작업장.md 19.11): 디자인 작업들의 Penpot 파일(본 파일 + AI 사본)을 왼쪽에 늘어놓고,
// 고른 파일을 가운데 Penpot 편집기로 연다. 오른쪽은 첫 화면과 같은 Moda 대화이고, 칩 "이 파일"이 켜져 있으면(기본)
// 새 회차에 참조 { kind: 'design', id }를 붙인다 (서버가 그 파일의 작업을 붙여 넘긴다: AI는 그 작업의 AI 사본에서만 그린다)
export function DesignPanel({
  fileId,
  roomId,
  copy,
}: {
  fileId: string | null;
  roomId: string | null;
  copy: boolean;
}) {
  const list = useDesignFiles();
  const [picked, setPicked] = useState(fileId);
  const [useFile, setUseFile] = useState(true);
  const [folded, setFolded] = useState(false);
  // 좁은 창 · 폰에서는 Moda 칸이 편집기를 덮는다: 처음엔 접어 두고 "Moda" 단추로 연다 (2026-12-08)
  useEffect(() => {
    if (window.matchMedia('(max-width: 1100px)').matches) setFolded(true);
  }, []);
  const files = list.data?.files ?? [];
  const inRoom = roomId ? files.filter((f) => f.roomId === roomId) : [];
  const file =
    files.find((f) => f.itemId === picked) ??
    inRoom.find((f) => f.hasAiCopy) ??
    inRoom[0] ??
    files[0] ??
    null;

  function pick(next: DesignFile) {
    setPicked(next.itemId);
    window.history.replaceState(null, '', `${HREF}?file=${next.itemId}`);
  }

  /** 보내기 직전: 칩이 켜져 있으면 이 파일을 참조로 붙인다 */
  async function prepare(body: ChatMessageBody): Promise<ChatMessageBody | null> {
    if (!file || !useFile) return body;
    return { ...body, refs: [...(body.refs ?? []), { kind: 'design', id: file.itemId }] };
  }

  const chip =
    file &&
    (useFile ? (
      <span className="moda-chip" title={`${file.roomName} · ${file.title}`}>
        <Icon name="photo" />
        <span className="clamp-1">이 파일: {file.title}</span>
        <button
          type="button"
          className="moda-chip-x"
          aria-label="이 파일 빼기"
          title="이 파일 빼기"
          onClick={() => setUseFile(false)}
        >
          <Icon name="x" />
        </button>
      </span>
    ) : (
      <button type="button" className="moda-chip ghost" onClick={() => setUseFile(true)}>
        이 파일 넣기
      </button>
    ));

  return (
    <div
      className={folded ? 'browser-window design-window folded' : 'browser-window design-window'}
    >
      <nav className="design-files" aria-label="디자인 파일">
        {list.error && <p className="error">{list.error}</p>}
        {list.data && files.length === 0 && (
          <p className="rows-empty">
            디자인 작업의 Penpot 파일이 아직 없어요. 작업에서 "Penpot에서 가져오기"로 더해요
          </p>
        )}
        {files.map((f) => (
          <button
            key={f.itemId}
            type="button"
            className="design-file"
            aria-current={f.itemId === file?.itemId ? 'true' : undefined}
            onClick={() => pick(f)}
          >
            {f.thumbVersionId ? (
              <img src={`/api/room-versions/${f.thumbVersionId}/file`} alt="" loading="lazy" />
            ) : (
              <span className="design-file-blank" aria-hidden>
                <Icon name="photo" />
              </span>
            )}
            <span className="design-file-name clamp-1">{f.title}</span>
            <span className="design-file-room clamp-1">
              {f.roomName}
              {f.hasAiCopy && ' · AI 사본 있음'}
            </span>
          </button>
        ))}
      </nav>
      <div className="design-main">
        {file ? (
          <DesignStage
            key={file.itemId}
            file={file}
            connected={list.data?.connected ?? false}
            startCopy={copy && file.roomId === roomId}
          />
        ) : (
          list.data === null && <p className="rows-empty">읽는 중…</p>
        )}
      </div>
      {folded ? (
        <button type="button" className="browser-chat-open" onClick={() => setFolded(false)}>
          <Icon name="chat" />
          Moda
        </button>
      ) : (
        <aside className="browser-chat" aria-label="Moda">
          <div className="browser-chat-bar">
            <b>Moda</b>
            <button
              type="button"
              className="icon-button"
              aria-label="Moda 칸 접기"
              title="Moda 칸 접기"
              onClick={() => setFolded(true)}
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="browser-chat-body">
            <ModaThread address={false} prepare={prepare} newChip={chip} />
          </div>
        </aside>
      )}
    </div>
  );
}
