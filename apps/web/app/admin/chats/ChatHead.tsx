'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useProjects } from '../../_task/live';
import type { Chat } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { HOME_HREF, PROJECTS_HREF } from '../menu';
import { ChatTitle } from './ChatTitle';
import './console-home.css';

// 대화 화면의 머리 (2026-12-09): 뒤로(첫 화면) · 이름(누르면 바꾸기) · "대화 · 프로젝트 없음" 또는 그 프로젝트로 가는 줄.
// 프로젝트가 없으면 "프로젝트로 열기" (POST api/chats/:id/project: 대화 이름의 프로젝트를 열어 묶는다, 두 번 눌러도 하나).
// 작업에서 연 대화 · 바깥 요청의 대화는 프로젝트로 열지 않는다
export function ChatHead({ chat, onChanged }: { chat: Chat; onChanged: () => void }) {
  const action = useAction();
  const projects = useProjects();
  const project = chat.projectId
    ? (projects.data?.items.find((p) => p.id === chat.projectId) ?? null)
    : null;

  const open = () =>
    void action.run(
      'open',
      () => api('POST', `/api/chats/${chat.id}/project`, { version: chat.version }),
      {
        done: '프로젝트로 열었어요',
        reload: onChanged,
        conflict: '그사이 바뀐 대화예요. 다시 눌러 주세요',
      },
    );

  return (
    <div className="chat-head">
      <Link className="chat-back" href={HOME_HREF} aria-label="첫 화면">
        <Icon name="back" />
      </Link>
      <div className="chat-head-main">
        <ChatTitle chat={chat} onChanged={onChanged} />
        <small>
          {chat.projectId ? (
            <>
              대화 · 프로젝트{' '}
              <Link href={`${PROJECTS_HREF}/${chat.projectId}`}>{project?.name ?? '…'}</Link>
            </>
          ) : chat.roomId ? (
            '대화 · 작업에서 연 대화'
          ) : (
            '대화 · 프로젝트 없음'
          )}
        </small>
        {action.problem && <small className="error">{action.problem}</small>}
      </div>
      {!chat.projectId && !chat.roomId && (
        <button
          type="button"
          className="ghost small"
          disabled={action.busy !== null}
          onClick={open}
        >
          프로젝트로 열기
        </button>
      )}
    </div>
  );
}
