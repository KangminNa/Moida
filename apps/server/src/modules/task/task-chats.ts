import { ChatQuery } from './chat/chat.query';
import { ChatService } from './chat/chat.service';
import { ChatAskService } from './chat/chat-ask.service';
import { ChatDraftsService } from './chat/chat-drafts.service';
import { ChatForkQuery } from './chat/chat-fork.query';
import { ChatOptionsQuery } from './chat/chat-options.query';
import { ChatPauseService } from './chat/chat-pause.service';
import { ChatRefsQuery } from './chat/chat-refs.query';
import { ChatResultService } from './chat/chat-result.service';
import { ChatRivalQuery } from './chat/chat-rival.query';
import { ChatRivalService } from './chat/chat-rival.service';
import { ChatTakenQuery } from './chat/chat-taken.query';
import { ChatTakeoverQuery } from './chat/chat-takeover.query';
import { ChatTrashQuery } from './chat/chat-trash.query';
import { ChatUpdateQuery } from './chat/chat-update.query';
import { ChatUpdateService } from './chat/chat-update.service';
import { ProjectOfferService } from './chat/project-offer.service';
import { RunLiveQuery } from './chat/run-live.query';
import { RunLiveService } from './chat/run-live.service';
import { RunLiveBoard } from './chat/run-live-board';
import { WorkFolderService } from './chat/work-folder.service';
import { DecisionQuery } from './decision/decision.query';
import { DecisionService } from './decision/decision.service';

// 대화 묶음의 읽기 · 쓰기 (task.module이 길어지지 않게 TaskJobs처럼 목록만, 2026-12-08): 대화 · 휴지통,
// 소식(agent_updates · post_update), 시안 고르기(offer_drafts, P4), 결과 결재(검토 루프 · 카드), 멈추기 · 판단 기록(2026-12-09), 실시간 보기(2026-12-10). 처리기는 task.module이 잇는다
// biome-ignore lint/complexity/noStaticOnlyClass: 모듈에 펼칠 목록 하나
export class TaskChats {
  static readonly PROVIDERS = [
    ChatQuery,
    ChatTrashQuery,
    ChatService,
    ChatAskService,
    ChatUpdateService,
    ChatDraftsService,
    ProjectOfferService,
    WorkFolderService,
    ChatUpdateQuery,
    ChatResultService,
    ChatPauseService,
    ChatRivalQuery,
    ChatRivalService,
    ChatForkQuery,
    ChatRefsQuery,
    ChatOptionsQuery,
    ChatTakenQuery,
    ChatTakeoverQuery,
    DecisionService,
    DecisionQuery,
    // 실시간 보기 (2026-12-10): run_live → 메모리 판 → 대화의 SSE
    RunLiveQuery,
    RunLiveBoard,
    RunLiveService,
  ] as const;
}
