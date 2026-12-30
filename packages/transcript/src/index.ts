// Claude Code · Codex 세션 파일을 정리본 줄로 바꾸는 파서 (docs/세션.md)
import { ClaudeReader } from './claude-reader';
import { CodexReader } from './codex-reader';
import type { Tool } from './line';
import type { Reader } from './reader';

export type { Line, LineRole, ReadCounts, SessionMeta, SignalKind, Tool } from './line';
export type { Reader, ReaderState } from './reader';
export { Survey } from './survey';

/**
 * 파서의 판. 정리본 줄을 만드는 규칙이 바뀌면 올린다: 서버가 옛 판으로 만든 세션의 정리본을 원본에서 다시 만든다
 * (2: 회차 · 대상 C1, 3: 회차 질문의 낱말 turns.terms C3a, 4: 데스크톱 일의 앱 · 상대 V4, 5: 비밀값을 더 많이 가린다 docs/비밀가리기.md,
 * 6: 일하는 중에 보낸 말)
 */
export const PARSE_REV = 6;

export function readerFor(tool: Tool): Reader {
  return tool === 'codex' ? new CodexReader() : new ClaudeReader();
}
export {
  type CardRef,
  type CardSession,
  type CardText,
  type CardTurn,
  PlanCards,
} from './plan-cards';
export {
  type Lexeme,
  type PairCount,
  PlanLearn,
  type SectionCount,
} from './plan-learn';
export { type CardNote, type NoteKind, type PackNote, PlanNotes } from './plan-notes';
export {
  type ChooseRole,
  type PackExcerpt,
  type PackFor,
  type PackLevel,
  type PackPick,
  type PackSection,
  type Placed,
  PlanPack,
} from './plan-pack';
export {
  type PlanQuestion,
  type PlanQuestionInput,
  PlanQuestionReader,
} from './plan-question';
export { PlanScore, type Scored, type ScoreFacts, type ScoreTarget } from './plan-score';
export { type EdgeKind, PlanSpread, type Spread, type SpreadEdge } from './plan-spread';
export { type Pick, type PlanAnswer, type PlanSession, PlanSurvey } from './plan-survey';
export { type SurveyLexed, SurveyLexicon } from './plan-survey-lexicon';
export { SurveyPack, type SurveyPacked } from './plan-survey-pack';
export { type Pushed, PushedFiles } from './pushed-files';
export { RepoOf } from './repo-of';
export { type SessionFile, SessionFiles } from './session-files';
export { type PushCaller, type PushReply, SessionUploader, UploadFailed } from './session-uploader';

export { type Target, TargetExtractor, type TargetKind, type TargetVerb } from './targets';
export {
  type Turn,
  TurnSplitter,
  TurnState,
  type TurnStateKind,
  type TurnStateView,
  type TurnTarget,
} from './turns';
