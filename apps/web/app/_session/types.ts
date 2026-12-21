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
