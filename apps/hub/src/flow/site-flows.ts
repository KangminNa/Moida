import { randomUUID } from 'node:crypto';
import type { BookFile } from '../book-file';
import { HandError } from '../hands';
import { LocalRefusal, LocalScripts } from '../local/local-scripts';
import type { Permits } from '../permits';
import type { Envelope } from '../protocol';
import type { SavedApi } from '../site/site-book';
import type { Json } from '../site/site-call';
import { FlowPost, type FlowSend, type FlowWhy } from './flow-post';
import { keyable, rowsOf } from './flow-rows';
import { type FlowSaved, type Rest, SiteFlow, type Turned } from './site-flow';

// 이 컴퓨터가 새것을 확인하는 사이트들 (docs/허브.md 8p장). pc_flow가 더하고 앱 · 웹에서 끈다.
// 서버에는 어느 사이트의 무엇을 몇 분마다 보는지와 새것의 수만 간다. 읽은 글은 pc_flow read의 답으로만 나간다.
// 켜고 끈 것은 서버의 것이 맞다. 이 컴퓨터에서 누른 것(ours)만 서버가 받을 때까지 이쪽이 앞선다

export interface FlowAsk {
  readonly taskId: string;
  readonly site: string;
  readonly name: string;
  readonly api: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly key: string;
  readonly minutes: number;
  readonly instruction: string;
}

/** 파일의 한 줄: 이 컴퓨터에서 켜고 끈 것을 서버가 아직 모르면 ours */
export type FlowLine = FlowSaved & { readonly ours?: true };

/** 앱 화면 · pc_flow list의 하나 */
export interface FlowView {
  readonly id: string;
  readonly site: string;
  readonly name: string;
  readonly minutes: number;
  readonly state: SiteFlow['state'];
  readonly reason: SiteFlow['reason'];
  readonly checkedAt: string | null;
}

export interface FlowsParts {
  /** 배운 API 하나 부르기 (SiteApis.value) */
  readonly value: (
    args: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
  ) => Promise<{ readonly api: SavedApi; readonly value: Json }>;
  readonly show: () => void;
  readonly now?: () => number;
}

const MAX = 5;
const ASK_MS = 60_000;

export class SiteFlows {
  static readonly TICK_MS = 15_000;
  private flows = new Map<string, SiteFlow>();
  private readonly ours = new Set<string>();
  private book: BookFile<FlowLine> | null = null;
  private post: FlowPost | null = null;
  private permits: () => Permits | null = () => null;
  private timer: NodeJS.Timeout | null = null;
  private stopping = new AbortController();
  private ticking = false;

  constructor(private readonly parts: FlowsParts) {}

  /** 서버에 붙을 때마다 그 서버 · 기기의 목록. 앞 로그인의 것은 멈춘다 */
  use(book: BookFile<FlowLine>, send: FlowSend, permits: () => Permits | null): void {
    this.close();
    this.stopping = new AbortController();
    this.post = new FlowPost(send);
    this.permits = permits;
    this.book = book;
    this.ours.clear();
    this.flows = new Map();
    for (const { ours, ...saved } of book.list) {
      if (ours) this.ours.add(saved.id);
      this.flows.set(saved.id, this.make(saved));
    }
    this.timer = setInterval(() => void this.tick(), SiteFlows.TICK_MS);
    this.timer.unref?.();
    this.parts.show();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.stopping.abort();
  }

  /** hello에 싣는 것. 여기 없는 것을 서버는 지운다 */
  get ids(): string[] {
    return [...this.flows.keys()];
  }

  get views(): FlowView[] {
    return [...this.flows.values()].map((f) => ({
      id: f.saved.id,
      site: f.saved.site,
      name: f.saved.name,
      minutes: f.saved.minutes,
      state: f.state,
      reason: f.reason,
      checkedAt: f.checkedAt === null ? null : new Date(f.checkedAt).toISOString(),
    }));
  }

  /** 때가 된 것을 하나씩 확인한다 */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    const { signal } = this.stopping;
    try {
      for (const flow of [...this.flows.values()]) {
        if (signal.aborted) return;
        if (this.flows.get(flow.saved.id) === flow) await flow.tick(signal);
      }
    } finally {
      this.ticking = false;
    }
  }

  /** 켠다. 목록을 두 번 불러 새것을 가릴 수 있는지 보고, 지금 있는 것은 읽은 것으로 친다 */
  async save(ask: FlowAsk): Promise<{ view: FlowView; seen: number }> {
    const stop = this.rest();
    if (stop === 'paused') throw new LocalRefusal('paused', '이 컴퓨터가 멈춰 있어요');
    if (stop) throw new LocalRefusal('no_grant', '이 컴퓨터를 다룰 권한이 없어요');
    const same = [...this.flows.values()].find(
      (f) => f.saved.site === ask.site && f.saved.name === ask.name,
    );
    if (!same && this.flows.size >= MAX)
      throw new LocalRefusal('too_many', `한 컴퓨터에서 ${MAX}개까지예요. 안 쓰는 것을 멈춰요`);
    const { signal } = this.stopping;
    const rows = await this.probe(ask, SiteFlows.within(signal));
    // 부르는 사이 다른 로그인으로 바뀌었다
    if (signal.aborted) throw new LocalRefusal('offline', '서버와 연결이 바뀌었어요. 다시');
    const id = same?.saved.id ?? LocalScripts.uuidv7();
    const kept = same?.saved.api === ask.api && same.saved.key === ask.key;
    // 같은 목록이면 아직 넘기지 못한 것을 잃지 않는다
    const build = () => {
      const { seen, batch, next, told } = same?.saved ?? {
        seen: [],
        batch: null,
        next: null,
        told: [],
      };
      const waiting = kept ? { seen, batch, next } : { seen: [], batch: null, next: null };
      return this.make({ ...ask, id, on: true, ended: null, ...waiting, told });
    };
    const answer = await this.post?.state(build(), 'saved');
    if (answer !== 'ok') {
      this.report(same ?? build(), same ? 'status' : 'gone');
      throw new LocalRefusal(answer?.code ?? 'offline', answer?.message ?? '로그인이 풀렸어요');
    }
    // 답을 기다리는 사이 앞의 것이 더 본 것까지
    const flow = build();
    this.flows.set(id, flow);
    this.ours.delete(id);
    if (!kept) flow.baseline(rows);
    this.keep();
    this.parts.show();
    return { view: this.view(id), seen: rows.length };
  }

  /** 새것 한 묶음의 줄들 */
  async read(id: string, batch: string): Promise<{ rows: Json[]; gone: number }> {
    const out = await this.get(id)
      .read(batch, this.stopping.signal)
      .catch((e) => {
        if (e instanceof HandError) throw new LocalRefusal(e.code, e.message);
        throw e;
      });
    if (!out) throw new LocalRefusal('not_found', '그 묶음이 없어요');
    return out;
  }

  /** 지운다 (앱에서 사람이, 또는 Moda가). 서버의 스케줄도 함께 없어진다 */
  remove(id: string): boolean {
    const flow = this.flows.get(id);
    if (!flow) return false;
    this.drop(id);
    this.report(flow, 'gone');
    return true;
  }

  /** 이 컴퓨터에서 켜고 끈다. 끊겨 있으면 붙을 때 서버에 알린다 */
  turn(id: string, on: boolean): void {
    const flow = this.flows.get(id);
    if (!flow || flow.saved.on === on) return;
    this.ours.add(id);
    flow.turn(on);
  }

  /** 서버의 메시지. 이 목록의 것이면 true */
  take(msg: Envelope): boolean {
    const d = msg.data;
    if (msg.type === 'welcome')
      // 연결 준비가 끝난 뒤에
      queueMicrotask(() => {
        for (const flow of this.flows.values()) {
          this.report(flow, this.ours.has(flow.saved.id) ? 'switched' : 'status');
          flow.reconnected();
        }
      });
    if (msg.type === 'flow.turn') {
      this.flows.get(d.flowId as string)?.turned(d.batch as string, d.state as Turned);
      return true;
    }
    if (msg.type === 'flow.set') {
      this.set(d.flowId as string, d.state as 'on' | 'off' | 'gone');
      return true;
    }
    if (msg.type !== 'error') return false;
    return this.post?.refused(msg) ?? false;
  }

  private set(id: string, state: 'on' | 'off' | 'gone'): void {
    if (this.post?.set(id, state)) return;
    const flow = this.flows.get(id);
    if (!flow) return;
    if (state === 'gone') {
      this.drop(id);
      return;
    }
    const on = state === 'on';
    if (this.ours.has(id)) {
      // 이 컴퓨터에서 누른 것을 서버가 받았을 때까지는 이쪽이 맞다
      if (flow.saved.on === on) this.ours.delete(id);
      this.keep();
      return;
    }
    if (flow.saved.on !== on) flow.turn(on);
  }

  /** 두 번 불러 번호가 그대로인지 본다: 부를 때마다 바뀌는 칸이면 늘 새것으로 보인다 */
  private async probe(ask: FlowAsk, signal: AbortSignal) {
    try {
      const first = await this.parts.value({ ...ask }, signal);
      const field = first.api.plan.fields.find((f) => f.at === ask.key);
      if (!field || !keyable(field)) {
        const names = first.api.plan.fields.filter(keyable).map((f) => f.at);
        throw new LocalRefusal(
          'invalid_input',
          names.length > 0
            ? `key는 줄마다 다른 번호 칸이에요: ${names.join(' · ')}`
            : '이 API에는 줄마다 다른 번호 칸이 없어요. 번호 칸을 넣어 다시 배워요',
        );
      }
      const before = rowsOf(first.value, ask.key);
      const rows = rowsOf((await this.parts.value({ ...ask }, signal)).value, ask.key);
      const marks = new Set(rows?.map((r) => r.mark));
      const stay = before?.filter((r) => marks.has(r.mark)).length ?? 0;
      if (!before || !rows || stay * 2 < before.length)
        throw new LocalRefusal('invalid_input', 'key의 값이 부를 때마다 달라요. 다른 칸을 골라요');
      return rows;
    } catch (error) {
      if (error instanceof HandError) throw new LocalRefusal(error.code, error.message);
      throw error;
    }
  }

  private make(saved: FlowSaved): SiteFlow {
    const flow: SiteFlow = new SiteFlow(saved, {
      ask: async (f, signal) =>
        (
          await this.parts.value(
            { site: f.site, api: f.api, args: f.args },
            SiteFlows.within(signal),
          )
        ).value,
      rest: () => this.rest(),
      newId: randomUUID,
      tell: (f, b) => this.post?.fresh(f.id, b.id, b.marks.length, b.missed) ?? false,
      keep: () => this.keep(),
      changed: () => {
        if (this.flows.get(flow.saved.id) !== flow) return;
        this.parts.show();
        this.report(flow, this.ours.has(flow.saved.id) ? 'switched' : 'status');
      },
      now: this.parts.now,
    });
    return flow;
  }

  private rest(): Rest | null {
    const permits = this.permits();
    const no = permits ? permits.deny({ hands: ['desktop'] }, 'desktop', null, 'read') : 'paused';
    return no === null ? null : no === 'paused' ? 'paused' : 'no_grant';
  }

  private report(flow: SiteFlow, why: FlowWhy): void {
    void this.post?.state(flow, why);
  }

  private get(id: string): SiteFlow {
    const flow = this.flows.get(id);
    if (!flow) throw new LocalRefusal('not_found', '그 자동화가 이 컴퓨터에 없어요');
    return flow;
  }

  private view(id: string): FlowView {
    return this.views.find((v) => v.id === id) as FlowView;
  }

  private drop(id: string): void {
    this.flows.delete(id);
    this.ours.delete(id);
    this.keep();
    this.parts.show();
  }

  private keep(): void {
    this.book?.put(
      '1',
      [...this.flows.values()].map((f) => ({
        ...f.saved,
        ...(this.ours.has(f.saved.id) ? { ours: true as const } : {}),
      })),
    );
  }

  private static within(signal: AbortSignal): AbortSignal {
    return AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]);
  }
}
