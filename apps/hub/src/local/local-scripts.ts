import { randomBytes } from 'node:crypto';
import { addSpent, type Spent } from '../ask/spent';
import type { HubRuns, StartOptions } from '../hub-runs';
import type { Permits } from '../permits';
import type { UpType } from '../protocol';
import type { RunEventKind, ScriptSpec, StepSpec } from '../script';

// 앱의 로컬 MCP(pc_*)가 돌린 스크립트들 (M3, docs/허브.md 5j). 앱이 id를 만들고 먼저 돌리며,
// 기록(script.local → 사건)은 서버에 올린다 (서버가 원본, 끊기면 LocalOutbox에 쌓였다가 다시 붙으면).
// 여기는 pc_status · pc_reply가 읽는 앱 메모리의 상태다: 일(task)마다 자기 스크립트만 보인다. 끝난 것까지 200개

/** pc_* 도구가 돌려주는 거절 */
export class LocalRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Status = 'running' | 'escalated' | 'done' | 'failed' | 'stopped';

/** 지켜보는 대화의 답을 보낼 때 (V5b) */
export interface RunExtra {
  /** 서버의 기록에 남길 모습 (답 글을 뺀 것) */
  readonly logged: ScriptSpec;
  readonly watchId: string;
  readonly sends: StartOptions['sends'];
}

interface LocalRecord {
  readonly id: string;
  readonly taskId: string;
  readonly goal: string;
  readonly dryRun: boolean;
  readonly createdAt: string;
  /** 사람이 앱에서 눌러 보내는 답 (V5b): 회차가 끝나도 끝까지 보낸다 */
  readonly released: boolean;
  status: Status;
  escalation: Readonly<Record<string, unknown>> | null;
  waiting: Readonly<Record<string, unknown>> | null;
  summary: string | null;
  result: unknown;
  l2Turns: number;
  endedAt: string | null;
  /** 서버가 기록을 받지 않은 까닭 (error code) */
  refused: string | null;
  /** 사람에게 물은 때와 답을 기다린 시간 */
  askedAt: number | null;
  personMs: number;
}

export class LocalScripts {
  static readonly MAX = 200;
  private readonly records = new Map<string, LocalRecord>();
  /** 일 id + request_id → 스크립트 id (같은 요청은 처음 것) */
  private readonly requests = new Map<string, string>();
  /** 보낸 script.local의 봉투 id → 스크립트 id (서버의 error re) */
  private readonly pending = new Map<string, string>();
  private readonly waiters = new Map<string, Set<() => void>>();
  /** 일 id → 대화 id (러너의 한 줄에서) */
  private readonly chats = new Map<string, string>();
  /** 일 id → 이 컴퓨터가 쓴 시간 (앱의 대화에 보인다) */
  private readonly used = new Map<string, Spent>();

  constructor(
    private readonly runs: HubRuns,
    /** 마지막으로 받은 권한 (끊겨도 둔다). 받은 적 없으면 null */
    private readonly permits: () => Permits | null,
  ) {}

  /** 돌린다. 같은 일의 같은 request_id면 처음 스크립트 id */
  run(
    taskId: string,
    script: ScriptSpec,
    dryRun: boolean,
    requestId: string | null,
    extra?: RunExtra,
  ): string {
    const key = requestId === null ? null : `${taskId}:${requestId}`;
    const same = key === null ? undefined : this.requests.get(key);
    if (same && this.records.has(same)) return same;
    const permits = this.permits();
    if (permits === null)
      throw new LocalRefusal(
        'offline',
        '서버에서 권한을 받은 적이 없어요. 앱이 서버에 붙은 뒤에 다시',
      );
    if (permits.paused) throw new LocalRefusal('paused', '이 컴퓨터가 멈춰 있어요');
    if (this.runs.outbox.full)
      throw new LocalRefusal('offline_full', '서버와 끊긴 채 기록이 너무 많이 쌓였어요');
    const id = LocalScripts.uuidv7();
    const record: LocalRecord = {
      id,
      taskId,
      goal: script.goal,
      dryRun,
      createdAt: new Date().toISOString(),
      released: extra !== undefined,
      status: 'running',
      escalation: null,
      waiting: null,
      summary: null,
      result: null,
      l2Turns: 0,
      endedAt: null,
      refused: null,
      askedAt: null,
      personMs: 0,
    };
    this.keep(record);
    if (key !== null) this.requests.set(key, id);
    this.runs.outbox.push('script.local', {
      id,
      taskId,
      script: extra?.logged ?? script,
      ...(dryRun ? { dryRun } : {}),
      ...(extra ? { watchId: extra.watchId } : {}),
    });
    this.runs.start(id, script, dryRun, {
      local: { watch: (kind, data, result) => this.note(record, kind, data, result) },
      permits: () => this.permits() ?? permits,
      sends: extra?.sends,
      owner: taskId,
      chat: () => this.chats.get(taskId) ?? taskId,
    });
    return id;
  }

  /** 러너가 알린 이 일의 대화. 최근 200개만 */
  heard(taskId: string, chatId: string): void {
    this.chats.set(taskId, chatId);
    const oldest = this.chats.keys().next().value;
    if (this.chats.size > LocalScripts.MAX && oldest !== undefined) this.chats.delete(oldest);
  }

  /** 이 일의 대화. 모르면 null */
  chatOf(taskId: string): string | null {
    return this.chats.get(taskId) ?? null;
  }

  /** 다른 일이 화면을 쓰지 않는 사이에 */
  alone<T>(run: () => Promise<T>): Promise<T> {
    return this.runs.alone(run);
  }

  /** 이 일에서 이 컴퓨터가 쓴 시간. 한 번 읽으면 비운다 */
  takeSpent(taskId: string): Spent {
    const spent = this.used.get(taskId) ?? {};
    this.used.delete(taskId);
    return spent;
  }

  private use(taskId: string, spent: Spent): void {
    this.used.set(taskId, addSpent(this.used.get(taskId) ?? null, spent));
    const oldest = this.used.keys().next().value;
    if (this.used.size > LocalScripts.MAX && oldest !== undefined) this.used.delete(oldest);
  }

  /** 마지막으로 받은 권한 */
  get permitsNow(): Permits | null {
    return this.permits();
  }

  /** 화면 차례를 기다리는 대화들 (앱의 작업 목록) */
  get inLine(): readonly string[] {
    const queued = [...this.records.values()].filter((r) => r.waiting?.for === 'queue');
    return queued.flatMap((r) => this.chats.get(r.taskId) ?? []);
  }

  /** 스크립트 하나 (그 일의 것만) */
  get(taskId: string, id: string): Readonly<LocalRecord> {
    const record = this.records.get(id);
    if (!record || record.taskId !== taskId)
      throw new LocalRefusal('not_found', '이 일이 돌린 스크립트가 아니에요');
    return record;
  }

  /** 물었거나(escalated) 끝날 때까지, 길어야 ms만큼 기다린다 */
  async wait(taskId: string, id: string, ms: number): Promise<Readonly<LocalRecord>> {
    const record = this.get(taskId, id);
    if (record.status !== 'running' || ms <= 0) return record;
    await new Promise<void>((resolve) => {
      const set = this.waiters.get(id) ?? new Set();
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      set.add(done);
      this.waiters.set(id, set);
    });
    return record;
  }

  /** Moda의 답: 물은 자리부터 이 단계들로 */
  reply(taskId: string, id: string, steps: readonly StepSpec[]): void {
    const record = this.get(taskId, id) as LocalRecord;
    if (record.status !== 'escalated')
      throw new LocalRefusal('not_escalated', 'Moda에게 물은 스크립트에만 답할 수 있어요');
    record.status = 'running';
    record.escalation = null;
    this.runs.outbox.push('event', { scriptId: id, kind: 'reply', data: { steps: steps.length } });
    this.runs.reply(id, steps);
  }

  stop(taskId: string, id: string): void {
    this.get(taskId, id);
    this.runs.stop(id, 'Moda가 멈췄어요');
  }

  /** 그 일의 AI가 끝났다 (null이면 러너가 꺼졌다): 남은 스크립트를 멈춘다. 사람이 누른 답(V5b)은 둔다 */
  left(taskId: string | null): void {
    for (const r of this.records.values())
      if (r.endedAt === null && !r.released && (taskId === null || r.taskId === taskId))
        this.runs.stop(r.id, 'Moda의 일이 끝나 멈췄어요');
    const ended = taskId === null ? [...this.records.values()].map((r) => r.taskId) : [taskId];
    for (const id of new Set(ended)) this.runs.leave(id);
  }

  /** 봉투를 보냈다 (HubRuns가 알린다) */
  sent(type: UpType, data: Readonly<Record<string, unknown>>, msgId: string): void {
    if (type !== 'script.local') return;
    this.pending.set(msgId, data.id as string);
    if (this.pending.size > LocalScripts.MAX)
      this.pending.delete(this.pending.keys().next().value as string);
  }

  /** 서버가 메시지를 받지 않았다: 그 메시지가 로컬 스크립트의 기록이면 스크립트를 멈춘다 (기록 없이 돌지 않는다) */
  refused(msgId: string, code: string, message: string): void {
    const id = this.pending.get(msgId);
    if (id === undefined) return;
    this.pending.delete(msgId);
    const record = this.records.get(id);
    if (record) record.refused = code;
    this.runs.stop(id, `서버가 기록을 받지 않았어요 (${code}${message ? `: ${message}` : ''})`);
  }

  private note(
    record: LocalRecord,
    kind: RunEventKind,
    data: Readonly<Record<string, unknown>>,
    result?: unknown,
  ): void {
    if (kind === 'step.start' || kind === 'confirm.done') record.waiting = null;
    if (kind === 'confirm.wait') record.askedAt = Date.now();
    if (kind === 'confirm.done' || kind === 'script.end') {
      if (record.askedAt !== null) record.personMs += Date.now() - record.askedAt;
      record.askedAt = null;
    }
    if (kind === 'queued') record.waiting = { for: 'queue', ahead: data.ahead ?? 0 };
    if (kind === 'confirm.wait') record.waiting = { for: 'confirm', ...data };
    if (kind === 'l2.turn') record.l2Turns += 1;
    if (kind === 'escalate') {
      record.status = 'escalated';
      record.escalation = data;
      this.wake(record.id);
    }
    if (kind === 'script.end') {
      const status = data.status;
      record.status = status === 'done' || status === 'stopped' ? status : 'failed';
      record.summary = typeof data.summary === 'string' ? data.summary : null;
      record.result = result ?? null;
      record.escalation = null;
      record.waiting = null;
      record.endedAt = new Date().toISOString();
      const screen = LocalScripts.screenMs(result);
      const all = Date.now() - Date.parse(record.createdAt);
      const hands = Math.max(0, all - screen - record.personMs);
      this.use(record.taskId, { screen, hands, person: record.personMs });
      this.wake(record.id);
    }
  }

  /** 화면을 보고 생각한 시간 (desktop.do의 결과) */
  private static screenMs(result: unknown): number {
    const outputs = (result as { outputs?: unknown } | null)?.outputs;
    if (!Array.isArray(outputs)) return 0;
    return outputs.reduce((sum: number, o) => {
      const { look = 0, think = 0 } = (o?.ms ?? {}) as Partial<Record<string, number>>;
      return sum + look + think;
    }, 0);
  }

  private wake(id: string): void {
    for (const done of [...(this.waiters.get(id) ?? [])]) done();
    this.waiters.delete(id);
  }

  private keep(record: LocalRecord): void {
    this.records.set(record.id, record);
    if (this.records.size <= LocalScripts.MAX) return;
    // 가장 오래된 끝난 것부터 버린다 (도는 것은 둔다)
    for (const [id, r] of this.records) {
      if (r.status === 'running' || r.status === 'escalated') continue;
      this.records.delete(id);
      for (const [key, value] of this.requests) if (value === id) this.requests.delete(key);
      return;
    }
  }

  /** UUIDv7: 앞 48비트가 밀리초 (서버의 id와 같은 차례) */
  static uuidv7(now = Date.now()): string {
    const b = randomBytes(16);
    b.writeUIntBE(now, 0, 6);
    b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
    b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
    const h = b.toString('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
}
