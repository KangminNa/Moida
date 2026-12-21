import type {
  SessionPlanStatsView,
  SessionUsesView,
} from '../../../server/src/modules/session/plan/session-plan.view';
import type {
  SessionFindView,
  SessionLinesView,
  SessionOutlineView,
  SessionTrailView,
} from '../../../server/src/modules/session/read/session-read.view';

// 세션(session)의 응답 모양 (S1f, 2026-12-16): 서버 view에서 그대로 가져온다

export type SessionList = ReturnType<SessionFindView['toJSON']>;
export type SessionItem = SessionList['sessions'][number];
export type SessionOutline = ReturnType<SessionOutlineView['toJSON']>;
export type SessionLines = ReturnType<SessionLinesView['toJSON']>;
export type SessionTurn = SessionOutline['turns'][number];
export type SessionTrail = ReturnType<SessionTrailView['toJSON']>;
// C2: 대화 하나가 본 세션 (계획 · 쓰임), 세션 하나와 이어진 세션
export type SessionUses = ReturnType<SessionUsesView['toJSON']>;
export type SessionUse = SessionUses['uses'][number];
// C3c: 계획 성적 (칸마다 넣음 · 읽힘 · 몫, 놓친 읽기, 말 → 대상 사전)
export type SessionPlanStats = ReturnType<SessionPlanStatsView['toJSON']>;
