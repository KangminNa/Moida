// 정리본 줄 하나와 세션 정보. 두 도구(Claude Code · Codex)의 원본을 이 모양 하나로 바꾼다 (docs/세션.md 3장).
// 원본은 서버에 그대로 남고 정리본은 원본에서 다시 만들 수 있다: 여기서 틀려도 파서를 고쳐 다시 만들면 된다.

export type Tool = 'claude_code' | 'codex';

export type LineRole = 'user' | 'assistant' | 'tool' | 'summary' | 'signal';

/** 신호 줄의 종류. 원문 대신 짧은 사실만 담는다 (원문은 AI가 읽지 못하는 원본에만) */
export type SignalKind =
  | 'tool_error'
  | 'denied'
  | 'hook_block'
  | 'hook_note'
  | 'interrupted'
  | 'compact'
  | 'files_changed'
  | 'api_error';

export interface Line {
  role: LineRole;
  kind: SignalKind | null;
  /** 도구 줄 · 도구에 붙은 신호의 도구 이름 */
  tool: string | null;
  text: string;
  /** 길이 제한으로 잘렸는가 */
  cut: boolean;
  at: string | null;
  /** 원본에서 이 줄이 나온 자리 (Claude uuid · tool_use id, Codex ordinal). 세션 안에서 하나뿐이라 다시 넣어도 겹치지 않는다 */
  ref: string;
}

export type ParentKind = 'subagent' | 'fork' | 'clear';

export interface SessionMeta {
  sourceId: string | null;
  cwd: string | null;
  branch: string | null;
  cliVersion: string | null;
  model: string | null;
  title: string | null;
  startedAt: string | null;
  lastAt: string | null;
  parent: { sourceId: string; kind: ParentKind } | null;
}

export interface ReadCounts {
  records: number;
  /** JSON이 아닌 줄 */
  broken: number;
  /** 이어 하기로 다시 붙은 같은 줄 */
  duplicates: number;
  /** 알고 버린 줄 (thinking · 상태 줄 · 하위 에이전트 줄 등) */
  skipped: number;
  /** 모르는 종류. 조용히 버리지 않고 센다 */
  unknown: Record<string, number>;
}

export const emptyMeta = (): SessionMeta => ({
  sourceId: null,
  cwd: null,
  branch: null,
  cliVersion: null,
  model: null,
  title: null,
  startedAt: null,
  lastAt: null,
  parent: null,
});
