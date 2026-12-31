import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Door } from './chrome-door';
import type { ChromeHelp } from './chrome-help';
import { PageWire } from './page-wire';

// "Chrome 직접 연결" 스위치와 연결 (docs/허브.md 8n장). 기본은 꺼짐이고 이 컴퓨터의 앱에서만 켠다.
// 켠 것이 허락이다: Chrome의 설정을 켜는 것과 붙을 때마다 묻는 창의 허용은 앱이 대신 누른다(ChromeHelp).
// 앱이 못 하면 그 사람이 누른다. 한 번 붙으면 이어 쓰고, 30분 쓰지 않으면 끊는다.
// 붙지 못했으면(거절 · 시간이 지남) 앱에서 다시 누를 때까지 스스로 붙지 않는다

/** off(꺼 둠) · setup(Chrome 설정이 꺼져 있거나 Chrome이 꺼져 있음) · idle(붙을 수 있음) · linking(앱이 대신 누르는 중) · asking(그 사람이 허용을 눌러야 함) · on · refused(붙지 못함) */
export type LinkState = 'off' | 'setup' | 'idle' | 'linking' | 'asking' | 'on' | 'refused';

/** 앱 화면의 권한 탭 (core → 앱 page) */
export interface PageView {
  readonly on: boolean;
  readonly state: LinkState;
  /** 껐는데 앱이 켠 Chrome 설정을 되돌리지 못했다 */
  readonly left?: true;
  /** 꺼진 채 Chrome 일을 한 대화: 그 대화에 켜기 카드를 한 번 보인다 (8n-4장) */
  readonly offer?: string;
}

const IDLE_MS = 30 * 60_000;
/** 설정을 켠 뒤 Chrome이 연결 자리를 열기를 기다린다 (ms × 번) */
const OPEN = { ms: 250, tries: 20 };

export class ChromeLink {
  private state: LinkState;
  private wire: PageWire | null = null;
  private opening: Promise<PageWire | null> | null = null;
  private idle: NodeJS.Timeout | null = null;
  /** Chrome의 설정을 앱이 켰다: 스위치를 끌 때 되돌린다 */
  private mine: boolean;
  /** 앱이 설정을 켜려다 안 됐다: 사람이 다시 누를 때까지 일하다 스스로 하지 않는다 */
  private stuck = false;
  /** 끄거나 다시 켤 때마다 오른다: 늦게 열린 연결을 쓰지 않게 */
  private turn = 0;
  /** 오래 쉬었어도 이어 둘까 (켜 둔 자동화가 있으면, 8r장) */
  keep: () => Promise<boolean> = async () => false;
  /** 켜기를 권한 대화 */
  private offered: string | null = null;

  constructor(
    private readonly file: string,
    private readonly door: Door,
    private readonly changed: (view: PageView) => void,
    private readonly idleMs = IDLE_MS,
    private readonly help: ChromeHelp | null = null,
  ) {
    const saved = this.saved();
    this.state = saved.on ? 'idle' : 'off';
    this.mine = saved.mine;
  }

  view(): PageView {
    const { state, offered } = this;
    return {
      ...{ on: state !== 'off', state },
      ...(state === 'off' && this.mine ? { left: true } : {}),
      ...(offered ? { offer: offered } : {}),
    };
  }

  /** 꺼져 있고 켜기를 권한 적이 없다. 한 번이라도 켜거나 권했으면 파일이 있다: 끈 것은 그 사람이 정한 것이다 */
  get fresh(): boolean {
    return this.state === 'off' && !existsSync(this.file);
  }

  /** 이 대화에서 켜기를 권한다. 이 컴퓨터에서 한 번만 */
  offer(chat: string): void {
    if (!this.fresh) return;
    this.offered = chat;
    this.save();
    this.changed(this.view());
  }

  /** 스위치. 켜면 Chrome이 준비됐는지만 본다 (붙는 것은 connect). 끄면 앱이 켠 Chrome 설정도 끈다 */
  async set(on: boolean): Promise<void> {
    if (on === (this.state !== 'off')) return;
    this.turn += 1;
    this.stuck = false;
    this.drop();
    this.state = on ? 'idle' : 'off';
    this.save();
    // 되돌리는 동안에는 "되돌리지 못했다"고 적지 않는다
    if (on || !this.mine) this.changed(this.view());
    else this.changed({ on: false, state: 'off' });
    return on ? this.look() : this.restore();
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

  /**
   * 붙는다. 이미 붙었으면 그대로. 못 붙으면 null이고 까닭은 view().state.
   * person: 그 사람이 앱에서 눌렀다 (아니면 일하는 중이다)
   */
  connect(ms: number, person: boolean): Promise<PageWire | null> {
    if (this.open) return Promise.resolve(this.open);
    if (this.state === 'off') return Promise.resolve(null);
    if (person) this.stuck = false;
    this.opening ??= this.attempt(ms).finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  /** 쓰는 중: 쉬는 시간을 다시 센다 */
  used(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.rest(), this.idleMs);
    this.idle.unref();
  }

  private async rest(): Promise<void> {
    const { idle } = this;
    const keep = await this.keep().catch(() => false);
    if (idle !== this.idle) return; // 그사이 다시 썼거나 끊었다
    if (keep) this.used();
    else this.drop();
  }

  close(): void {
    this.turn += 1;
    this.drop();
  }

  private async attempt(ms: number): Promise<PageWire | null> {
    const { turn } = this;
    let address = await this.door.address();
    if (turn !== this.turn) return null;
    if (!address && !this.stuck) address = await this.turnOn();
    if (turn !== this.turn) return null;
    if (!address) {
      this.become('setup');
      return null;
    }
    const allow = (await this.help?.ready()) ?? null;
    if (turn !== this.turn) return null;
    this.become(allow ? 'linking' : 'asking');
    let going = true;
    const pressing = allow?.(() => going && turn === this.turn).then((ok) => {
      if (!ok && going && turn === this.turn) this.become('asking');
    });
    const wire: PageWire | null = await PageWire.open(address, ms, () => {
      if (this.wire !== wire) return;
      this.wire = null;
      if (this.state === 'on') this.become('idle');
    });
    going = false;
    await pressing;
    if (turn !== this.turn) {
      wire?.close();
      return null;
    }
    this.wire = wire;
    this.become(wire ? 'on' : 'refused');
    if (wire) this.used();
    return wire;
  }

  /** Chrome의 설정을 켜고 연결 자리가 열리기를 기다린다 */
  private async turnOn(): Promise<string | null> {
    if (!this.help) return null;
    this.become('linking');
    const end = await this.help.setting(true);
    if (end !== 'done') {
      this.stuck = end === 'failed';
      return null;
    }
    this.mine = true;
    this.save();
    for (let i = 0; i < OPEN.tries; i++) {
      const address = await this.door.address();
      if (address) return address;
      await new Promise((r) => setTimeout(r, OPEN.ms));
    }
    this.stuck = true;
    return null;
  }

  /** 껐다: 앱이 켠 설정이면 되돌린다. 켜던 중이었으면 그것이 끝난 뒤에 */
  private async restore(): Promise<void> {
    await this.opening?.catch(() => null);
    if (!this.mine || this.state !== 'off') return;
    if ((await this.help?.setting(false)) === 'done') {
      this.mine = false;
      this.save();
    }
    this.changed(this.view());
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

  private save(): void {
    const { mine } = this;
    const data = JSON.stringify({ on: this.state !== 'off', mine });
    writeFileSync(`${this.file}.tmp`, data, { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  private saved(): { on: boolean; mine: boolean } {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { on?: unknown; mine?: unknown };
      return { on: raw.on === true, mine: raw.mine === true };
    } catch {
      return { on: false, mine: false };
    }
  }
}
