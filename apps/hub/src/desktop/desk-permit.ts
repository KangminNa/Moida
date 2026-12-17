import type { DeskClient } from './desk-client';

// macOS의 OS 권한 (H4b, docs/허브.md 8j장): 손쉬운 사용(나무 · 누르기 · 키)과 화면 기록(찍기).
// 지금 모습만 읽어 앱 화면에 알리고, 시스템의 묻는 창은 사람이 앱에서 "권한 켜기"를 누를 때만 띄운다 (시작할 때 묻지 않는다).
// 켜기는 그 컴퓨터의 사람만 한다: 서버 · Moda · 웹으로 켜는 길은 없다 (원칙 7)

export interface OsPerm {
  readonly accessibility: boolean;
  readonly events: boolean;
  readonly screen: boolean;
}

export class DeskPermit {
  static readonly CHECK_MS = 20_000;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly desk: DeskClient,
    private readonly show: (perm: OsPerm) => void,
  ) {}

  /** 지금 모습을 읽어 알린다. 다 켜질 때까지 가끔 다시 본다 (켠 뒤 앱을 다시 열어야 할 수 있다) */
  async check(): Promise<OsPerm | null> {
    const perm = DeskPermit.read(await this.desk.call('perm').catch(() => null));
    if (!perm) return null;
    this.show(perm);
    const all = perm.accessibility && perm.events && perm.screen;
    if (all) this.stop();
    else if (!this.timer) {
      this.timer = setInterval(() => void this.check(), DeskPermit.CHECK_MS);
      this.timer.unref?.();
    }
    return perm;
  }

  /** 사람이 앱에서 누른 "권한 켜기": 시스템의 묻는 창 */
  async ask(): Promise<void> {
    await this.desk.call('perm_ask').catch(() => null);
    await this.check();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  static read(data: unknown): OsPerm | null {
    if (typeof data !== 'object' || data === null) return null;
    const d = data as Record<string, unknown>;
    if (d.supported !== true) return null;
    return {
      accessibility: d.accessibility === true,
      events: d.events === true,
      screen: d.screen === true,
    };
  }
}
