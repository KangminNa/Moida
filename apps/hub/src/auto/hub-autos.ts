import type { PushCaller } from '@moida/transcript';

// 앱의 자동화 화면 (docs/허브.md 8r장): 이 컴퓨터에서 하는 스케줄과 지난 실행.
// 서버에는 이 앱의 로그인으로만 닿는 도구(schedules_here · schedule_act)로 묻는다. 만들고 고치는 것은 대화에서 말로 한다.
// 창이 보이는 동안만 되풀이해 묻는다. 팀원의 앱과 옛 서버에는 도구가 없어 화면도 보이지 않는다(can)

/** 지난 실행 한 줄: done · nothing(새것 없음) · held(멈춰 둠) · failed · skipped(건너뜀) */
export interface AutoRun {
  readonly slot: string;
  readonly outcome: string;
  readonly note: string;
}

export interface AutoItem {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly instruction: string;
  readonly enabled: boolean;
  /** time(정한 시각) · arrive(새것이 오면) */
  readonly trigger: string;
  readonly mode: string;
  readonly atMinute: number | null;
  readonly weekdays: readonly number[];
  readonly everyHours: number | null;
  readonly everyMinutes: number | null;
  readonly runAt: string | null;
  readonly graceMinutes: number;
  readonly nextAt: string | null;
  readonly lateFrom: string | null;
  readonly chatId: string | null;
  /** queued · running · waiting. 없으면 null */
  readonly doing: string | null;
  readonly runs: readonly AutoRun[];
}

export interface AutosView {
  readonly can: boolean;
  readonly items: readonly AutoItem[];
  /** 누른 것을 보내는 중인 자동화 */
  readonly busy: string | null;
  readonly error: string | null;
}

/** version은 그 화면이 보여 준 것 */
export interface AutoPress {
  readonly do: 'run' | 'on' | 'off';
  readonly id: string;
  readonly version: number;
}

type Row = Readonly<Record<string, unknown>>;

export class HubAutos {
  private static readonly EVERY_MS = 10_000;
  private static readonly EMPTY: AutosView = { can: false, items: [], busy: null, error: null };

  private now: AutosView = HubAutos.EMPTY;
  /** 도는 고리의 번호. 바뀌면 앞 고리는 멈춘다 */
  private round = 0;
  /** 읽기의 번호. 늦게 온 옛 목록이 새것을 덮지 않게 */
  private reads = 0;
  private open = false;

  constructor(
    private readonly caller: PushCaller,
    private readonly loggedIn: () => boolean,
    private readonly changed: (view: AutosView) => void,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  watch(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    this.round += 1;
    if (open && this.loggedIn()) void this.follow(this.round);
  }

  /** 이 컴퓨터에 켜 둔 자동화가 있나. 지금 서버에 묻는다 */
  async waiting(): Promise<boolean> {
    if (this.loggedIn()) await this.read();
    return this.now.items.some((i) => i.enabled);
  }

  async press({ do: action, id, version }: AutoPress): Promise<void> {
    if (this.now.busy !== null || !this.loggedIn()) return;
    this.show({ busy: id, error: null });
    const mine = ++this.reads;
    let error: string | null = null;
    try {
      const at = { schedule_id: id, version, action };
      const reply = await this.caller.call('schedule_act', at);
      if ('refused' in reply) error = reply.refused.message || '하지 못했어요';
      else if (mine === this.reads) this.show({ items: HubAutos.items(reply.value) });
    } catch {
      error = '서버에 닿지 않아요. 잠시 뒤 다시 눌러 주세요';
    }
    if (this.now.busy !== id) return; // 그사이 로그아웃했다
    if (error !== null) await this.read();
    this.show({ busy: null, error });
  }

  /** 로그아웃: 비우고 멈춘다 */
  clear(): void {
    this.round += 1;
    this.reads += 1;
    this.open = false;
    this.show(HubAutos.EMPTY);
  }

  private show(part: Partial<AutosView>): void {
    this.now = { ...this.now, ...part };
    this.changed(this.now);
  }

  private async follow(round: number): Promise<void> {
    while (this.round === round) {
      await this.read();
      await this.sleep(HubAutos.EVERY_MS);
    }
  }

  /** 읽지 못하면 앞의 목록을 둔다. 연결이 끊긴 것은 작업 목록이 알린다 */
  private async read(): Promise<void> {
    const mine = ++this.reads;
    try {
      const reply = await this.caller.call('schedules_here', {});
      if (mine !== this.reads) return;
      if ('refused' in reply) {
        if (reply.refused.scope === 'tool') this.show({ can: false, items: [] });
        return;
      }
      this.show({ can: true, items: HubAutos.items(reply.value) });
    } catch {
      // 다음에 다시 읽는다
    }
  }

  private static items(value: Row): AutoItem[] {
    const rows = Array.isArray(value.schedules) ? (value.schedules as Row[]) : [];
    return rows.flatMap((row) => HubAutos.item(row) ?? []);
  }

  private static item(row: Row): AutoItem | null {
    const { schedule_id: id, version } = row;
    if (typeof id !== 'string' || typeof version !== 'number') return null;
    const text = (k: string) => (typeof row[k] === 'string' ? (row[k] as string) : null);
    const count = (k: string) => (typeof row[k] === 'number' ? (row[k] as number) : null);
    const list = (k: string) => (Array.isArray(row[k]) ? (row[k] as unknown[]) : []);
    return {
      ...{ id, version, enabled: row.enabled === true },
      title: text('title') ?? '',
      instruction: text('instruction') ?? '',
      trigger: text('trigger') ?? 'time',
      mode: text('mode') ?? '',
      atMinute: count('at_minute'),
      weekdays: list('weekdays').map(Number),
      everyHours: count('every_hours'),
      everyMinutes: count('every_minutes'),
      runAt: text('run_at'),
      graceMinutes: count('grace_minutes') ?? 0,
      nextAt: text('next_run_at'),
      lateFrom: text('late_from'),
      chatId: text('chat_id'),
      doing: text('doing'),
      runs: (list('runs') as Row[]).map((r) => ({
        slot: String(r.slot ?? ''),
        outcome: String(r.outcome ?? ''),
        note: String(r.note ?? ''),
      })),
    };
  }
}
