import {
  emptyMeta,
  type Line,
  type LineRole,
  type ReadCounts,
  type SessionMeta,
  type SignalKind,
} from './line';
import { LIMIT, TextShape } from './text-shape';

export type Rec = Record<string, unknown>;

export const rec = (value: unknown): Rec | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : null;

export const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** 지난 세션 찾기 MCP(moida-past)의 도구. Claude Code는 이름 앞에 mcp__moida-past__를 붙인다 */
const PAST_TOOL = /(^|__)past_(find|read|trail)$/;

/** 아직 결과를 받지 못한 도구 호출. 파일이 조각으로 들어오면 다음 조각까지 들고 간다 */
export interface PendingCall {
  name: string;
  target: string;
  at: string | null;
}

/** 다음 조각에서 이어 읽을 때 넘기는 상태 (JSON으로 저장할 수 있다) */
export interface ReaderState {
  meta: SessionMeta;
  pending: Record<string, PendingCall>;
  records: number;
  /** 파서마다 들고 가는 것 (Codex: 아직 끝나지 않은 회차) */
  carry: unknown;
}

// 두 도구 파서의 공통 뼈대: 한 줄(JSON)씩 받아 정리본 줄을 쌓고, take()로 꺼낸다.
// 모르는 줄 종류는 버리지 않고 센다. 깨진 줄은 그 줄만 건너뛴다.
export abstract class Reader {
  readonly counts: ReadCounts = { records: 0, broken: 0, duplicates: 0, skipped: 0, unknown: {} };
  protected meta: SessionMeta = emptyMeta();
  protected pending = new Map<string, PendingCall>();
  private out: Line[] = [];

  /** 앞 조각을 읽고 남긴 상태에서 이어 읽는다 */
  resume(state: ReaderState): this {
    this.meta = { ...state.meta };
    this.pending = new Map(Object.entries(state.pending));
    this.counts.records = state.records;
    this.restore(state.carry);
    return this;
  }

  /** 파일의 한 줄 (글 그대로) */
  feedText(text: string): void {
    if (!text.trim()) return;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      this.counts.broken++;
      return;
    }
    this.feed(value);
  }

  /** JSON으로 읽은 한 줄 */
  feed(value: unknown): void {
    const record = rec(value);
    if (!record) {
      this.counts.broken++;
      return;
    }
    this.counts.records++;
    this.handle(record);
  }

  /** 지금까지 만든 줄을 꺼낸다 */
  take(): Line[] {
    const lines = this.out;
    this.out = [];
    return lines;
  }

  /** 파일 끝: 결과 없이 끝난 도구 호출도 줄로 내보내고 남은 줄을 꺼낸다 */
  finish(): Line[] {
    for (const [id, call] of this.pending)
      this.emit('tool', `${call.name} ${call.target}`.trim(), Infinity, call.at, `tool:${id}`, {
        tool: call.name,
      });
    this.pending.clear();
    this.flush();
    return this.take();
  }

  get session(): SessionMeta {
    return { ...this.meta };
  }

  state(): ReaderState {
    return {
      meta: { ...this.meta },
      pending: Object.fromEntries(this.pending),
      records: this.counts.records,
      carry: this.carry(),
    };
  }

  protected abstract handle(record: Rec): void;

  protected carry(): unknown {
    return null;
  }

  protected restore(_carry: unknown): void {}

  /** 파일 끝이나 회차 끝에 모아 둔 것을 내보낸다 (Codex 회차) */
  protected flush(): void {}

  /** 만든 줄을 받는 곳. 회차 단위로 모아야 하는 파서(Codex)는 바꿔 끼운다 */
  protected deliver(line: Line): void {
    this.push(line);
  }

  /** 꺼낼 줄에 바로 더한다 */
  protected push(line: Line): void {
    this.out.push(line);
  }

  protected unknown(type: string): void {
    this.counts.unknown[type] = (this.counts.unknown[type] ?? 0) + 1;
  }

  protected touch(at: string | null): void {
    if (!at) return;
    if (!this.meta.startedAt || at < this.meta.startedAt) this.meta.startedAt = at;
    if (!this.meta.lastAt || at > this.meta.lastAt) this.meta.lastAt = at;
  }

  /** 사람 · 어시스턴트의 말. 끼워 넣은 글을 지우고 비면 줄을 만들지 않는다 */
  protected say(role: 'user' | 'assistant', raw: string, at: string | null, ref: string): void {
    const text = TextShape.stripInjected(raw);
    if (!text) return;
    // 제목이 따로 없으면 첫 사람 말 (Claude의 ai-title · custom-title이 오면 그것으로 바뀐다)
    if (role === 'user' && this.meta.title === null)
      this.meta.title = TextShape.firstLine(text, LIMIT.title);
    this.emit(role, text, LIMIT.say, at, ref);
  }

  protected signal(
    kind: SignalKind,
    text: string,
    at: string | null,
    ref: string,
    tool: string | null = null,
  ): void {
    this.emit('signal', text, LIMIT.signal, at, ref, { kind, tool });
  }

  /** 도구 한 줄: "이름 대상 → 결과" */
  protected toolLine(id: string, call: PendingCall, result: string, at: string | null): void {
    const head = `${call.name} ${call.target}`.trim();
    // 찾기 도구가 돌려준 옛 세션의 글은 싣지 않는다: 지난 글이 이 세션의 글로 불어난다 (F2)
    const shaped = TextShape.clip(PAST_TOOL.test(call.name) ? '' : result.trim(), LIMIT.result);
    const text = shaped.text ? `${head} → ${shaped.text}` : head;
    this.emit('tool', text, Infinity, call.at ?? at, `tool:${id}`, {
      tool: call.name,
      cut: shaped.cut,
    });
  }

  protected emit(
    role: LineRole,
    text: string,
    max: number,
    at: string | null,
    ref: string,
    extra: { kind?: SignalKind; tool?: string | null; cut?: boolean } = {},
  ): void {
    const shaped = TextShape.clip(text, max);
    this.deliver({
      role,
      kind: extra.kind ?? null,
      tool: extra.tool ?? null,
      text: shaped.text,
      cut: shaped.cut || extra.cut === true,
      at,
      ref,
    });
  }
}
