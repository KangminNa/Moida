import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';
import type { ImportTally, SessionImport, SessionsView } from './session-import';

/** 저절로 모으기의 설정 (이 컴퓨터에 하나, ~/.moida/hub-sessions-auto.json) */
export interface AutoSettings {
  readonly on: boolean;
  /** 이 때(ISO) 뒤에 바뀐 세션만 저절로. null이면 전부 */
  readonly since: string | null;
  readonly tools: readonly Tool[];
  /** 준비 카드에서 한 번 물었는가 (켜기 · 나중에 어느 쪽이든) */
  readonly asked: boolean;
}

/** 앱 화면에 보일 저절로 모으기 */
export interface AutoView extends AutoSettings {
  /** 다음 차례(ISO). 꺼져 있거나 서버에 붙지 않았으면 null */
  readonly nextAt: string | null;
  /** 마지막 저절로 모으기의 결과 */
  readonly last: ImportTally | null;
  /** 이 컴퓨터가 CLI(moida session push)로도 보낸 적이 있다: 같은 세션이 둘이 될 수 있다 */
  readonly cliToo: boolean;
}

/** 앱의 세션 탭이 받는 것 (core → 앱 sessions) */
export interface SessionsScreen extends SessionsView {
  readonly auto: AutoView;
}

/** 시계 (시험이 바꿔 끼운다) */
export interface AutoClock {
  now(): number;
  every(ms: number, run: () => void): { stop(): void };
}

const REAL_CLOCK: AutoClock = {
  now: () => Date.now(),
  every: (ms, run) => {
    const timer = setInterval(run, ms);
    timer.unref?.();
    return { stop: () => clearInterval(timer) };
  },
};

// 세션 저절로 모으기 (B1, docs/세션.md 3d): 켜 두면 서버에 붙어 있는 동안 5분마다 바뀐 세션을 보낸다.
// 보내는 길 · 이어 보내기 · 기억은 사람이 누르는 가져오기(SessionImport, T6)와 같다. 파일 감시는 쓰지 않는다:
// OS마다 다르고, 세션 파일은 쓰는 중에도 이어 보내면 되므로 5분 훑기로 충분하다.
// 앞 차례가 아직 돌면 건너뛴다 (SessionImport.run이 null). 앱이 꺼져 있던 동안의 것은 다음에 붙을 때 첫 차례가 줍는다
export class SessionAuto {
  static readonly EVERY_MS = 5 * 60_000;
  static readonly TOOLS: readonly Tool[] = ['claude_code', 'codex'];
  private static readonly OFF: AutoSettings = {
    on: false,
    since: null,
    tools: SessionAuto.TOOLS,
    asked: false,
  };
  private settings: AutoSettings;
  private last: ImportTally | null = null;
  private nextAt: number | null = null;
  private timer: { stop(): void } | null = null;

  constructor(
    private readonly file: string,
    private readonly sessions: SessionImport,
    /** 서버에 붙어 있는가 (로그인 · 보낸 자리 기억이 있는가) */
    private readonly ready: () => boolean,
    /** 화면을 다시 그리게 */
    private readonly changed: () => void,
    /** CLI가 보낸 자리 파일 (~/.moida/sessions-pushed.json) */
    private readonly cliFile: string,
    private readonly clock: AutoClock = REAL_CLOCK,
  ) {
    this.settings = this.read();
  }

  /**
   * 앱에서 켜기 · 끄기 · 도구 고르기 (사람이 누를 때만). from: 처음 켤 때 'now'(지금부터) · 'all'(옛 세션도).
   * 무엇이든 받으면 물은 것으로 친다 (준비 카드의 "나중에"는 on: false)
   */
  set(on: boolean, from: 'now' | 'all' | null, tools: readonly Tool[] | null): void {
    const was = this.settings;
    const picked = tools?.filter((t) => SessionAuto.TOOLS.includes(t)) ?? was.tools;
    const since =
      on && !was.on && from !== null
        ? from === 'all'
          ? null
          : new Date(this.clock.now()).toISOString()
        : was.since;
    this.settings = { on, since, tools: picked.length ? picked : was.tools, asked: true };
    this.write();
    if (on && !was.on) this.kick();
    else if (!on) this.halt();
    this.changed();
  }

  /** 서버에 붙었을 때 (로그인 · 다시 붙기): 켜져 있으면 바로 한 번, 그 뒤 5분마다 */
  kick(): void {
    if (!this.settings.on) return;
    this.timer ??= this.clock.every(SessionAuto.EVERY_MS, () => void this.tick());
    void this.tick();
  }

  /** 앱을 끄거나 로그아웃할 때 */
  halt(): void {
    this.timer?.stop();
    this.timer = null;
    this.nextAt = null;
  }

  /** 한 차례: 꺼져 있거나 붙지 않았으면 건너뛴다 */
  async tick(): Promise<void> {
    if (!this.settings.on || !this.ready()) return;
    this.nextAt = this.clock.now() + SessionAuto.EVERY_MS;
    const { since, tools } = this.settings;
    const tally = await this.sessions.run({ since, tools }).catch(() => null);
    if (tally) this.last = tally;
    this.changed();
  }

  /** 5분을 기다리지 않고 지금 바뀐 것을 보낸다 (지난 세션을 고르기 직전, F1). 꺼 두었으면 아무것도 보내지 않는다 */
  async flush(): Promise<void> {
    await this.tick();
  }

  view(): AutoView {
    return {
      ...this.settings,
      nextAt:
        this.settings.on && this.nextAt !== null && this.ready()
          ? new Date(this.nextAt).toISOString()
          : null,
      last: this.last,
      cliToo: existsSync(this.cliFile),
    };
  }

  private read(): AutoSettings {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<AutoSettings>;
      const tools = Array.isArray(raw.tools)
        ? raw.tools.filter((t): t is Tool => SessionAuto.TOOLS.includes(t as Tool))
        : [];
      return {
        on: raw.on === true,
        since: typeof raw.since === 'string' ? raw.since : null,
        tools: tools.length ? tools : SessionAuto.TOOLS,
        asked: raw.asked === true,
      };
    } catch {
      return SessionAuto.OFF;
    }
  }

  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.settings, null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, this.file);
  }
}
