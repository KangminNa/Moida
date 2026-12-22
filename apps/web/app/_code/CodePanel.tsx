'use client';

import { CodeChanges } from './CodeChanges';
import { CodeFiles } from './CodeFiles';
import { CodeNotes } from './CodeNotes';
import { useCodeDesk } from './use-desk';
import './code.css';

/** 폴더 하나와 그 안에서 고른 파일 (변경 · 파일 화면이 함께 받는다) */
export type CodePlace = {
  hubId: string;
  /** 작업 폴더 (원본이나 사본) */
  dir: string;
  file: string | null;
  onFile: (path: string | null) => void;
  /** Moda가 이 세션에서 일하는 중인가: 자주 다시 읽는다 */
  working: boolean;
};

// 세션의 코드 (O3 2026-12-22, docs/허브.md 5o): 바뀐 파일을 보고(변경) 폴더에서 찾아 고친다(파일). 줄에 적은 메모는 모아서 Moda에게 보낸다.
// 파일은 그 컴퓨터의 앱이 그때 읽고 쓴다. 메모와 저장하지 않은 글은 이 브라우저 탭에만 있다 (use-desk)
export function CodePanel({
  hubId,
  dir,
  base,
  view,
  file,
  onFile,
  chat,
  onSent,
}: {
  hubId: string;
  dir: string;
  /** 사본을 시작한 커밋. 원본 폴더면 null */
  base: string | null;
  view: 'changes' | 'files';
  file: string | null;
  onFile: (path: string | null) => void;
  chat: { id: string; version: number; working: boolean };
  /** 메모를 보낸 뒤 (대화로 돌아간다) */
  onSent: () => void;
}) {
  const { desk, change } = useCodeDesk(hubId, dir);
  const place: CodePlace = { hubId, dir, file, onFile, working: chat.working };
  return (
    <div className="code-desk">
      {view === 'changes' ? (
        <CodeChanges {...place} base={base} chat={chat} onSent={onSent} />
      ) : (
        <CodeFiles {...place} />
      )}
      {desk.notes.length > 0 && (
        <CodeNotes chat={chat} notes={desk.notes} change={change} onOpen={onFile} onSent={onSent} />
      )}
    </div>
  );
}
