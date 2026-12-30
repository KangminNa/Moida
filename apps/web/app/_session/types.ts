import type { SessionNoteListView } from '../../../server/src/modules/session/note/session-note.view';
import type {
  SessionPlanStatsView,
  SessionUsesView,
} from '../../../server/src/modules/session/plan/session-plan.view';
import type {
  SessionFindView,
  SessionFoldersView,
  SessionLinesView,
  SessionOutlineView,
  SessionSourceView,
  SessionTrailView,
} from '../../../server/src/modules/session/read/session-read.view';
import type { SessionRuleListView } from '../../../server/src/modules/session/rule/session-rule.view';
import type { SessionWithheldView } from '../../../server/src/modules/session/share/session-share.view';

// 세션(session)의 응답 모양 (S1f, 2026-12-16): 서버 view에서 그대로 가져온다

export type SessionList = ReturnType<SessionFindView['toJSON']>;
export type SessionFolders = ReturnType<SessionFoldersView['toJSON']>;
export type SessionItem = SessionList['sessions'][number];
export type SessionOutline = ReturnType<SessionOutlineView['toJSON']>;
export type SessionLines = ReturnType<SessionLinesView['toJSON']>;
export type SessionTurn = SessionOutline['turns'][number];
export type SessionTrail = ReturnType<SessionTrailView['toJSON']>;
// C2: 대화 하나가 본 세션 (계획 · 쓰임), 세션 하나와 이어진 세션
export type SessionUses = ReturnType<SessionUsesView['toJSON']>;
// C3c: 계획 성적 (칸마다 넣음 · 읽힘 · 몫, 놓친 읽기, 말 → 대상 사전)
export type SessionPlanStats = ReturnType<SessionPlanStatsView['toJSON']>;
// F3: 사람의 AI 도구에 보내지 않는 세션
export type SessionWithheld = ReturnType<SessionWithheldView['toJSON']>;
// 되풀이된 지적의 규칙 (docs/세션.md 12장)
export type SessionNotes = ReturnType<SessionNoteListView['toJSON']>;
export type SessionNote = SessionNotes['notes'][number];
export type SessionRules = ReturnType<SessionRuleListView['toJSON']>;
export type SessionRule = SessionRules['rules'][number];
/** 도구의 세션 번호로 찾은 세션 (허브.md 5p-4) */
export type SessionSource = ReturnType<SessionSourceView['toJSON']>;
