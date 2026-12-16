import {
  type Line,
  PARSE_REV,
  type ReaderState,
  readerFor,
  type SessionMeta,
} from '@moida/transcript';
import type { LineKind, LineRow, SessionTool } from '../session.tables';

/** 조각을 읽고 다음 조각에 넘기는 상태 (sessions.parse_state, JSON) */
export interface ParseState {
  reader: ReaderState | null;
  /** 아직 줄바꿈이 오지 않은 마지막 줄의 바이트 (base64). 큰 줄(그림이 든 줄)은 여러 조각에 걸쳐 온다 */
  tail: string | null;
  /** 꼬리가 TAIL_MAX를 넘어 이번 줄은 건너뛰는 중 (다음 줄바꿈까지) */
  skipping: boolean;
}

/** 정리본 줄 하나 (표의 줄에서 세션 · 순번을 뺀 것, 저장소가 붙인다) */
export type ParsedLine = Omit<LineRow, 'session_id' | 'seq'>;

/** 조각 하나를 읽은 결과 */
export interface ParsedChunk {
  lines: ParsedLine[];
  meta: SessionMeta;
  state: ParseState;
  /** 이번 조각에서 만난 모르는 줄 종류 (깨진 줄 · 너무 큰 줄도 이름을 붙여 센다) */
  unknown: Record<string, number>;
}

// 원본 조각(바이트) → 정리본 줄 (S1b, docs/세션.md 4장). 파서는 @moida/transcript (CLI와 같은 것).
// 상태가 없다: 앞 조각이 남긴 ParseState를 받아 이어 읽고 새 상태를 돌려준다. 받기와 다시 파싱이 같은 길을 쓴다.
// 파일 끝(finish)은 부르지 않는다: 세션 파일은 늘 자랄 수 있어 결과를 기다리는 도구 호출은 상태에 남는다
// biome-ignore lint/complexity/noStaticOnlyClass: 받기 · 다시 파싱이 함께 쓰는 판단 한 곳
export class SessionParsePolicy {
  /** 지금 파서의 판 (sessions.parse_rev). 낮은 판의 세션은 서버가 시작할 때 원본에서 다시 만든다 */
  static readonly REV = PARSE_REV;
  /** 한 줄로 들고 갈 꼬리의 끝 (넘으면 그 줄은 읽지 않고 line_too_large로 센다. 원본에는 남는다) */
  static readonly TAIL_MAX = 16 * 1024 * 1024;
  static readonly EMPTY: ParseState = { reader: null, tail: null, skipping: false };

  static stateOf(raw: unknown): ParseState {
    const value = (raw ?? {}) as Partial<ParseState>;
    return {
      reader: value.reader ?? null,
      tail: typeof value.tail === 'string' ? value.tail : null,
      skipping: value.skipping === true,
    };
  }

  static read(tool: SessionTool, before: ParseState, bytes: Buffer): ParsedChunk {
    const reader = readerFor(tool);
    if (before.reader) reader.resume(before.reader);
    const unknown: Record<string, number> = {};
    const head = before.tail ? Buffer.from(before.tail, 'base64') : Buffer.alloc(0);
    const all = head.length > 0 ? Buffer.concat([head, bytes]) : bytes;
    let skipping = before.skipping;
    let start = 0;
    for (let end = all.indexOf(10); end !== -1; end = all.indexOf(10, start)) {
      if (skipping) skipping = false;
      else reader.feedText(all.subarray(start, end).toString('utf8'));
      start = end + 1;
    }
    let tail: string | null = null;
    const rest = all.subarray(start);
    if (!skipping && rest.length > SessionParsePolicy.TAIL_MAX) {
      skipping = true;
      unknown.line_too_large = 1;
    } else if (!skipping && rest.length > 0) tail = rest.toString('base64');
    const counts = reader.counts;
    if (counts.broken > 0) unknown.broken = counts.broken;
    for (const [type, n] of Object.entries(counts.unknown))
      unknown[type] = (unknown[type] ?? 0) + n;
    return {
      lines: reader.take().map((line) => SessionParsePolicy.lineOf(line)),
      meta: reader.session,
      state: { reader: reader.state(), tail, skipping },
      unknown,
    };
  }

  /** 같은 세션 안에서 이미 넣은 자리(ref)는 빼고, 한 조각 안의 겹침도 하나만 */
  static fresh(lines: readonly ParsedLine[], seen: ReadonlySet<string>): ParsedLine[] {
    const taken = new Set(seen);
    return lines.filter((line) => {
      if (taken.has(line.source_ref)) return false;
      taken.add(line.source_ref);
      return true;
    });
  }

  private static lineOf(line: Line): ParsedLine {
    return {
      role: line.role,
      kind: SessionParsePolicy.kindOf(line),
      tool_name: line.tool,
      text: line.text,
      cut: line.cut,
      at: SessionParsePolicy.dateOf(line.at),
      source_ref: line.ref,
    };
  }

  private static kindOf(line: Line): LineKind {
    if (line.role === 'signal') return line.kind ?? 'api_error';
    if (line.role === 'tool' || line.role === 'summary') return line.role;
    return 'say';
  }

  static dateOf(value: string | null): Date | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
}
