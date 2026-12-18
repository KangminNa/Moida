import { execFile } from 'node:child_process';
import type { DeskClient } from './desk-client';

// macOS의 OS 권한 (H4b, docs/허브.md 8j장): 손쉬운 사용(나무 · 누르기 · 키)과 화면 기록(찍기).
// 지금 모습만 읽어 앱 화면에 알리고, 시스템의 묻는 창은 사람이 앱에서 "권한 켜기"를 누를 때만 띄운다 (시작할 때 묻지 않는다).
// 켜기는 그 컴퓨터의 사람만 한다: 서버 · Moda · 웹으로 켜는 길은 없다 (원칙 7)
// 켰는데도 꺼짐인 까닭 둘 (2026-12-18): macOS는 화면 기록 · 키 보내기 권한을 프로세스가 뜰 때 한 번 읽어서, 손가락을 새로 띄워야
// 바뀐 것을 본다. 그리고 서명하지 않은 앱은 판마다(또는 codesign으로 다시 서명하면) 다른 앱으로 보여, 목록에서 켜져 있는 것은 옛 판이다.
// 그래서 꺼진 동안에는 손가락을 새로 띄워 읽고, "다시 맞추기"는 이 앱의 권한 기록을 지운 뒤(tccutil reset) 묻는 창을 다시 띄운다

/** 앱 묶음 id (tauri.conf.json의 identifier) */
const BUNDLE = 'kr.ai.moida.hub';
/** 시스템 설정의 그 칸을 여는 주소 */
const PANES = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
} as const;

export interface OsPerm {
  readonly accessibility: boolean;
  readonly events: boolean;
  readonly screen: boolean;
}

export class DeskPermit {
  static readonly CHECK_MS = 20_000;
  private timer: NodeJS.Timeout | null = null;
  private last: OsPerm | null = null;

  constructor(
    private readonly desk: DeskClient,
    private readonly show: (perm: OsPerm) => void,
  ) {}

  /** 지금 모습을 읽어 알린다. 다 켜질 때까지 가끔 다시 본다 (켠 뒤 앱을 다시 열어야 할 수 있다) */
  async check(): Promise<OsPerm | null> {
    // 꺼진 것이 있었으면 손가락을 새로 띄워 읽는다 (뜬 뒤에 켠 권한은 새 프로세스만 본다)
    if (this.last && !DeskPermit.all(this.last)) this.desk.close();
    const perm = DeskPermit.read(await this.desk.call('perm').catch(() => null));
    if (!perm) return null;
    this.last = perm;
    this.show(perm);
    if (DeskPermit.all(perm)) this.stop();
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

  /** 사람이 누른 "다시 맞추기": 이 앱의 권한 기록을 지우고 손가락을 새로 띄워 묻는 창을 다시 */
  async reset(): Promise<void> {
    for (const service of ['Accessibility', 'ScreenCapture', 'PostEvent'])
      await new Promise<void>((done) =>
        execFile('tccutil', ['reset', service, BUNDLE], () => done()),
      );
    this.desk.close();
    await this.ask();
  }

  /** 시스템 설정의 그 칸을 연다 */
  open(pane: keyof typeof PANES): void {
    execFile('open', [PANES[pane]], () => {});
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  static all(perm: OsPerm): boolean {
    return perm.accessibility && perm.events && perm.screen;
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
