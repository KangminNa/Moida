import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Door } from './chrome-door';
import { PageWire } from './page-wire';

// "Chrome 직접 연결" 스위치와 연결 (docs/허브.md 8n장). 기본은 꺼짐이고 이 컴퓨터의 앱에서만 켠다.
// Chrome은 붙을 때마다 그 사람에게 묻는다(기억하기가 없다). 그래서 한 번 붙으면 이어 쓰고, 30분 쓰지 않으면 끊는다.
// 사람이 허용하지 않았으면 앱에서 다시 누를 때까지 묻지 않는다

/** off(꺼 둠) · setup(Chrome 설정이 꺼져 있거나 Chrome이 꺼져 있음) · idle(붙을 수 있음) · asking(Chrome이 묻는 중) · on · refused(허용하지 않음) */
export type LinkState = 'off' | 'setup' | 'idle' | 'asking' | 'on' | 'refused';

/** 앱 화면의 권한 탭 (core → 앱 page) */
export interface PageView {
  readonly on: boolean;
  readonly state: LinkState;
}

const IDLE_MS = 30 * 60_000;

export class ChromeLink {
  private state: LinkState;
  private wire: PageWire | null = null;
  private opening: Promise<PageWire | null> | null = null;
  private idle: NodeJS.Timeout | null = null;
  /** 끄거나 다시 켤 때마다 오른다: 늦게 열린 연결을 쓰지 않게 */
  private turn = 0;

  constructor(
    private readonly file: string,
    private readonly door: Door,
    private readonly changed: (view: PageView) => void,
    private readonly idleMs = IDLE_MS,
  ) {
    this.state = this.saved() ? 'idle' : 'off';
  }

  view(): PageView {
    return { on: this.state !== 'off', state: this.state };
  }

  /** 스위치. 켜면 Chrome이 준비됐는지만 본다 (붙는 것은 connect) */
  async set(on: boolean): Promise<void> {
    if (on === (this.state !== 'off')) return;
    this.turn += 1;
    this.drop();
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ on }), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.become(on ? 'idle' : 'off');
    if (on) await this.look();
  }

  /** 앱을 켤 때 · 화면이 물을 때: 붙지 않고 준비만 본다 */
  async look(): Promise<void> {
    const { turn } = this;
    if (this.state !== 'idle' && this.state !== 'setup') return this.changed(this.view());
    const ready = (await this.door.address()) !== null;
    if (turn === this.turn && (this.state === 'idle' || this.state === 'setup'))
      this.become(ready ? 'idle' : 'setup');
  }

  /** 일을 직접 연결로 할 수 있을까: 붙어 있거나, 물어봐도 되는 상태 */
  get willing(): boolean {
    return this.state !== 'off' && this.state !== 'refused';
  }

  /** 지금 붙어 있는 연결 */
  get open(): PageWire | null {
    return this.wire && !this.wire.closed ? this.wire : null;
  }

  /** 붙는다. 이미 붙었으면 그대로. 못 붙으면 null이고 까닭은 view().state */
  connect(ms: number): Promise<PageWire | null> {
    if (this.open) return Promise.resolve(this.open);
    if (this.state === 'off') return Promise.resolve(null);
    this.opening ??= this.attempt(ms).finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  /** 쓰는 중: 쉬는 시간을 다시 센다 */
  used(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.drop(), this.idleMs);
    this.idle.unref();
  }

  close(): void {
    this.turn += 1;
    this.drop();
  }

  private async attempt(ms: number): Promise<PageWire | null> {
    const { turn } = this;
    const address = await this.door.address();
    if (turn !== this.turn) return null;
    if (!address) {
      this.become('setup');
      return null;
    }
    this.become('asking');
    const wire: PageWire | null = await PageWire.open(address, ms, () => {
      if (this.wire !== wire) return;
      this.wire = null;
      if (this.state === 'on') this.become('idle');
    });
    if (turn !== this.turn) {
      wire?.close();
      return null;
    }
    this.wire = wire;
    this.become(wire ? 'on' : 'refused');
    if (wire) this.used();
    return wire;
  }

  private drop(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.wire?.close();
  }

  private become(state: LinkState): void {
    this.state = state;
    this.changed(this.view());
  }

  private saved(): boolean {
    try {
      return (JSON.parse(readFileSync(this.file, 'utf8')) as { on?: unknown }).on === true;
    } catch {
      return false;
    }
  }
}
