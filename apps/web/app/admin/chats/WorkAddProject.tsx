'use client';

import { useEffect } from 'react';
import type { Project } from '../../_task/types';
import { NewProjectPanel } from '../projects/NewProjectPanel';

// 프로젝트 추가 창 (2026-12-30): 왼쪽 목록의 "프로젝트 +". 주소 ?add=project로 열린다. 만들면 그 프로젝트의 새 작업으로 이어진다
export function WorkAddProject({
  reload,
  onDone,
  onClose,
}: {
  reload: () => Promise<void>;
  onDone: (project: Project) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="work-palette-back">
      <button type="button" className="work-palette-shade" aria-label="닫기" onClick={onClose} />
      <div className="work-palette work-add" role="dialog" aria-label="프로젝트 추가">
        <NewProjectPanel onClose={onClose} onMade={reload} onDone={onDone} />
      </div>
    </div>
  );
}
