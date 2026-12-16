// Claude Code · Codex 세션 파일을 정리본 줄로 바꾸는 파서 (docs/세션.md)
import { ClaudeReader } from './claude-reader';
import { CodexReader } from './codex-reader';
import type { Tool } from './line';
import type { Reader } from './reader';

export type { Line, LineRole, ReadCounts, SessionMeta, SignalKind, Tool } from './line';
export type { Reader, ReaderState } from './reader';
export { Survey } from './survey';

export function readerFor(tool: Tool): Reader {
  return tool === 'codex' ? new CodexReader() : new ClaudeReader();
}
