'use client';

import { useEffect, useState } from 'react';

// 놓은 · 붙여 넣은 파일을 어디에 둘지 묻기 (F안): 그 결과물의 새 버전 · 새 결과물 · 취소.
// 그림이면 작은 미리 보기 (브라우저 안의 주소, 닫으면 놓아 준다)
export function DropAsk({
  file,
  targetTitle,
  busy,
  onVersion,
  onNew,
  onCancel,
}: {
  file: File;
  /** 새 버전이 될 결과물의 이름 */
  targetTitle: string;
  busy: boolean;
  onVersion: () => void;
  onNew: () => void;
  onCancel: () => void;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className="board-ask" role="dialog" aria-label="올릴 곳 고르기">
      {preview ? (
        // biome-ignore lint/performance/noImgElement: 브라우저 안의 미리 보기 (blob 주소)
        <img src={preview} alt="" />
      ) : (
        <span className="board-ask-file">{file.name.split('.').pop()?.toUpperCase()}</span>
      )}
      <p>
        <b>{file.name}</b>
        <br />
        {targetTitle}의 새 버전으로 둘까요?
      </p>
      <button type="button" className="cta small" disabled={busy} onClick={onVersion}>
        새 버전으로
      </button>
      <button type="button" className="ghost" disabled={busy} onClick={onNew}>
        새 결과물로
      </button>
      <button type="button" className="ghost" disabled={busy} onClick={onCancel}>
        취소
      </button>
    </div>
  );
}
