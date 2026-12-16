import type { Line, ReadCounts, Tool } from './line';

type Tally = Record<string, number>;

/** 도구 하나의 셈. 이름 · 종류 · 개수만 담고 글 내용은 담지 않는다 */
export interface SurveyTool {
  files: number;
  bytes: number;
  records: number;
  broken: number;
  duplicates: number;
  skipped: number;
  /** CLI 판 */
  versions: Tally;
  /** 줄 종류 (Claude: type 또는 system/subtype, Codex: type 또는 event_msg.x · response_item.x) */
  types: Tally;
  /** Claude 메시지 블록 (user.text · assistant.tool_use …) */
  blocks: Tally;
  /** 줄 맨 위 칸 이름 (Codex는 payload.칸도) */
  keys: Tally;
  /** 정리본 줄 (role, 신호는 signal.kind) */
  lines: Tally;
  /** 파서가 모르는 종류 */
  unknown: Tally;
}

const add = (tally: Tally, key: string, n = 1): void => {
  tally[key] = (tally[key] ?? 0) + n;
};

const obj = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

// moida session survey의 셈: 내 세션 파일에 어떤 종류 · 칸이 얼마나 있는지, 파서가 무엇을 만들고 무엇을 모르는지.
// 내용은 읽어도 담지 않는다. 이 결과로 신호 종류 목록과 파서의 빈 곳을 정한다 (docs/세션.md 3장)
export class Survey {
  private readonly tools = new Map<Tool, SurveyTool>();

  file(tool: Tool, bytes: number): void {
    const t = this.of(tool);
    t.files++;
    t.bytes += bytes;
  }

  /** JSON으로 읽은 원본 한 줄 */
  record(tool: Tool, value: unknown): void {
    const t = this.of(tool);
    const o = obj(value);
    if (!o) return;
    t.records++;
    for (const key of Object.keys(o)) add(t.keys, key);
    const type = typeof o.type === 'string' ? o.type : '?';
    if (tool === 'codex') this.codex(t, type, obj(o.payload));
    else this.claude(t, type, o);
  }

  lines(tool: Tool, lines: readonly Line[]): void {
    const t = this.of(tool);
    for (const line of lines) add(t.lines, line.kind ? `signal.${line.kind}` : line.role);
  }

  reads(tool: Tool, counts: ReadCounts): void {
    const t = this.of(tool);
    t.broken += counts.broken;
    t.duplicates += counts.duplicates;
    t.skipped += counts.skipped;
    for (const [key, n] of Object.entries(counts.unknown)) add(t.unknown, key, n);
  }

  report(): Partial<Record<Tool, SurveyTool>> {
    return Object.fromEntries(this.tools);
  }

  private claude(t: SurveyTool, type: string, o: Record<string, unknown>): void {
    add(t.types, type === 'system' && typeof o.subtype === 'string' ? `system/${o.subtype}` : type);
    if (typeof o.version === 'string') add(t.versions, o.version);
    const content = obj(o.message)?.content;
    if (!Array.isArray(content)) return;
    for (const block of content) {
      const kind = obj(block)?.type;
      if (typeof kind === 'string') add(t.blocks, `${type}.${kind}`);
    }
  }

  private codex(t: SurveyTool, type: string, payload: Record<string, unknown> | null): void {
    const inner = typeof payload?.type === 'string' ? payload.type : null;
    add(
      t.types,
      inner && (type === 'event_msg' || type === 'response_item') ? `${type}.${inner}` : type,
    );
    if (type === 'session_meta' && typeof payload?.cli_version === 'string')
      add(t.versions, payload.cli_version);
    for (const key of Object.keys(payload ?? {})) add(t.keys, `payload.${key}`);
  }

  private of(tool: Tool): SurveyTool {
    let t = this.tools.get(tool);
    if (!t) {
      t = {
        files: 0,
        bytes: 0,
        records: 0,
        broken: 0,
        duplicates: 0,
        skipped: 0,
        versions: {},
        types: {},
        blocks: {},
        keys: {},
        lines: {},
        unknown: {},
      };
      this.tools.set(tool, t);
    }
    return t;
  }
}
