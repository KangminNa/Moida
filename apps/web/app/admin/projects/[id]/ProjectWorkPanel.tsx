'use client';

import Link from 'next/link';
import { ChatNewPanel } from '../../chats/ChatNewPanel';
import { ProjectAutomationLines } from './ProjectAutomationLines';
import { ProjectChatPanel } from './ProjectChatPanel';
import { ProjectDriveBox } from './ProjectDriveBox';
import './project-work.css';

// 프로젝트의 첫 탭 (2026-12-16 R5): 왼쪽 대화 목록 · 자동화, 오른쪽 새 대화 입력 · 프로젝트 폴더.
// 이어 둔 저장소는 머리(ProjectHead)에 보이고 설정 탭에서 바꾼다
export function ProjectWorkPanel({
  projectId,
  projectName,
  hasRepo,
  open,
}: {
  projectId: string;
  projectName: string;
  hasRepo: boolean;
  open: boolean;
}) {
  return (
    <div className="project-work">
      <div className="stack">
        <ProjectChatPanel projectId={projectId} />
        <ProjectAutomationLines projectId={projectId} />
      </div>
      <div className="stack project-aside">
        {open && <ChatNewPanel bare projectId={projectId} placeholder="이 프로젝트에서 말하기" />}
        <ProjectDriveBox projectId={projectId} projectName={projectName} open={open} />
        {!hasRepo && (
          <p className="note">
            저장소를 이으면 코드 일을 맡길 수 있어요 · <Link href="?tab=setup">설정</Link>
          </p>
        )}
      </div>
    </div>
  );
}
