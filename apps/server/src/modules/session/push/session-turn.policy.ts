import {
  type Line,
  type SignalKind,
  TargetExtractor,
  type Turn,
  TurnSplitter,
} from '@moida/transcript';
import type { ParsedLine } from './session-parse.policy';

// 정리본 줄 → 회차 (context 계획 C1, docs/세션.md 10장). 받기와 다시 파싱이 같은 길을 쓴다:
// 열린 마지막 회차에 새 줄을 이어 먹이고, 바뀐 회차(열린 것이 맨 앞)를 돌려준다. 자르기 · 대상 뽑기는 @moida/transcript (CLI와 같은 것)
// biome-ignore lint/complexity/noStaticOnlyClass: 받기 · 다시 파싱이 함께 쓰는 판단 한 곳
export class SessionTurnPolicy {
  /** first: lines[0]의 순번 (lines.seq) */
  static next(
    open: Turn | null,
    lines: readonly ParsedLine[],
    cwd: string | null,
    first: number,
  ): Turn[] {
    if (lines.length === 0) return [];
    const back = lines.map((line) => SessionTurnPolicy.lineOf(line));
    const targets = TargetExtractor.from(back, { cwd }, first);
    return TurnSplitter.continue(open, back, targets, first);
  }

  /** 서버의 줄 모양을 파서의 줄 모양으로 되돌린다 */
  static lineOf(line: ParsedLine): Line {
    return {
      role: line.role,
      kind: line.role === 'signal' ? (line.kind as SignalKind) : null,
      tool: line.tool_name,
      text: line.text,
      cut: line.cut,
      at: line.at ? line.at.toISOString() : null,
      ref: line.source_ref,
    };
  }
}
