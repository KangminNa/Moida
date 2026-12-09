'use client';

import { useProjectActivity } from '../../../_task/live';
import { ChatNewPanel } from '../../chats/ChatNewPanel';
import { ProjectChatPanel } from './ProjectChatPanel';

// 프로젝트 화면 오른쪽의 Moda 칸 (2026-12-09): 지금 상태 한 줄 · 이 프로젝트의 최근 대화 · 입력.
// 상태는 작업들의 활동에서: 승인을 기다리는 작업이 있으면 "고르기를 기다려요", 도는 작업이 있으면 그 일, 아니면 쉬는 중
export function ProjectModaAside({ projectId, open }: { projectId: string; open: boolean }) {
  const activity = useProjectActivity(projectId);
  const rooms = activity.data?.rooms ?? [];
  const waiting = rooms.find((r) => r.state === 'waiting');
  const working = rooms.find((r) => r.state === 'working');
  const status = waiting
    ? `${waiting.title} · 고르기를 기다려요`
    : working
      ? (working.now?.text ?? `${working.title} · 일하는 중`)
      : '쉬는 중';
  return (
    <div className="stack project-aside">
      <p className={waiting ? 'moda-status on' : 'moda-status'}>
        <span aria-hidden="true" />
        {status}
      </p>
      <ProjectChatPanel projectId={projectId} open={open} />
      {open && <ChatNewPanel bare projectId={projectId} placeholder="이 프로젝트에서 말하기" />}
    </div>
  );
}
