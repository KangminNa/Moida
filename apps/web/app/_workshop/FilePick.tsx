'use client';

import { useId, useState } from 'react';
import { FILE_ACCEPT, fileMaxMb } from './labels';
import type { Room } from './types';

// 파일 고르기 단추 (작업의 파일 · 시안 올리기): 형식은 작업 종류에 맞게, 크기는 서버 한도(20MB)를 넘기 전에 막는다.
// 그림은 줄이지 않고 원본 그대로 올린다 (시안 · 디자인 파일은 원본이 필요하다)
export function FilePick({
  kind,
  label,
  busy,
  onPick,
}: {
  kind: Room['kind'];
  label: string;
  busy: boolean;
  onPick: (file: File) => void;
}) {
  const id = useId();
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <label htmlFor={id} className={busy ? 'ghost disabled' : 'ghost'}>
        {busy ? '올리는 중' : label}
      </label>
      <input
        id={id}
        type="file"
        className="sr"
        accept={FILE_ACCEPT[kind]}
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          if (file.size > fileMaxMb(kind) * 1024 * 1024) {
            setProblem(`파일 하나는 ${fileMaxMb(kind)}MB까지예요`);
            return;
          }
          setProblem(null);
          onPick(file);
        }}
      />
      {problem && <span className="error">{problem}</span>}
    </>
  );
}
