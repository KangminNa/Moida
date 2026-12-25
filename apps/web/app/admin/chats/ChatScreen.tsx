'use client';

import { useRouter } from 'next/navigation';
import { useTeam } from '../../_account/team';
import { HOME_HREF } from '../menu';
import { ChatBrowser, ChatTasksProvider } from './ChatBrowser';
import { ChatThreadPanel } from './ChatThreadPanel';
import './console-home.css';

// 대화 화면 (2026-12-09): 프로젝트 줄 없이 대화 하나. 머리는 ChatThreadPanel의 ChatHead(뒤로 · 이름 · 프로젝트 · 프로젝트로 열기),
// 브라우저 일이 돌면 옆에 그 화면 (ChatBrowser). 휴지통으로 보내면 첫 화면으로
export function ChatScreen({ id }: { id: string }) {
  const router = useRouter();
  // 서버 브라우저의 화면은 관리자만 읽는다: 팀원에게는 대화만 (O5a)
  const { admin } = useTeam();
  return (
    <div className="chat-panes chat-screen">
      <ChatTasksProvider
        chat={id}
        render={(view) => admin && <ChatBrowser ids={view.ids} team={view.team} />}
      >
        <div className="chat-pane">
          <ChatThreadPanel id={id} onGone={() => router.push(HOME_HREF)} />
        </div>
      </ChatTasksProvider>
    </div>
  );
}
