import type { Hand, Mode } from './permits';

// 손: 브라우저 · 파일 · 셸 · 데스크톱 (H2~H4에서 하나씩 붙인다. H1은 약속만).
// 손은 모델 없이 움직이고(L1), 동작마다 권한 모드 · 대상 · 확인이 필요한지를 스스로 밝힌다.
// expect는 손이 OS 상태로 본다 (주소 · 글 · 파일 · 사건, DeskDive: 모델 없이 µs~ms)

export interface Condition {
  readonly text?: string;
  readonly url?: string;
  readonly path?: string;
  readonly event?: string;
}

export interface Verb {
  /** read면 읽기 권한으로, write면 쓰기 권한으로 */
  readonly mode: Mode;
  /** 동작의 대상 (사이트 주소 · 경로 · 앱 이름). 없으면 null: 손 전체 권한이 있어야 한다 */
  target(args: Readonly<Record<string, unknown>>): string | null;
  /**
   * 사람이 그 컴퓨터 화면에서 눌러야 하는가 (보내기 · 지우기 · 결제 · 그런 이름의 단추).
   * true면 실행 전에 Confirm에 묻는다. 서버 · Moda가 풀 길은 없다
   */
  confirm(args: Readonly<Record<string, unknown>>): boolean;
  /** 실행. 결과는 사건에 2KB로 줄여 실린다. signal이 서면 바로 멈춘다 */
  run(args: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<unknown>;
}

export interface HandDriver {
  readonly name: Hand;
  readonly verbs: Readonly<Record<string, Verb>>;
  /** 지금 상태가 조건에 맞는가 */
  matches(cond: Condition, signal: AbortSignal): Promise<boolean>;
  /** L2에게 줄 지금 화면의 짧은 요약 (접근성 표 · 주소 · 고른 것). 비밀번호 칸은 넣지 않는다 (원칙 8) */
  glance(signal: AbortSignal): Promise<string>;
}

/** 사람에게 묻는 창 (허브 셸이 띄운다). 시간이 지나면 false: 거절 (원칙 7) */
export interface Confirm {
  ask(question: {
    readonly hand: Hand;
    readonly verb: string;
    readonly summary: string;
  }): Promise<boolean>;
}

/** 확인 창이 없으면 늘 거절 (core만 돌 때) */
export const NO_CONFIRM: Confirm = { ask: async () => false };

/** 이름 바닥: 동작 · 단추 이름이 이러면 손이 무엇이라 하든 확인한다 (Freefall) */
export const DANGEROUS =
  /(^|[._])(send|delete|remove|pay|purchase|buy|submit|transfer|erase|format)($|[._])/;

export class Hands {
  private readonly drivers = new Map<Hand, HandDriver>();

  constructor(drivers: readonly HandDriver[] = []) {
    for (const d of drivers) this.drivers.set(d.name, d);
  }

  /** hello의 hands */
  get names(): Hand[] {
    return [...this.drivers.keys()];
  }

  driver(hand: Hand): HandDriver | null {
    return this.drivers.get(hand) ?? null;
  }

  verb(hand: Hand, verb: string): Verb | null {
    return this.drivers.get(hand)?.verbs[verb] ?? null;
  }

  /** L2에게 보일 쓸 수 있는 동작 목록 (손.동작) */
  catalog(allowed: readonly Hand[]): string[] {
    const out: string[] = [];
    for (const hand of allowed) {
      const d = this.drivers.get(hand);
      if (!d) continue;
      for (const [name, v] of Object.entries(d.verbs)) out.push(`${hand}.${name} (${v.mode})`);
    }
    return out;
  }

  /** 고른 손 가운데 하나라도 조건에 맞는가 (손마다 자기가 아는 칸만 본다) */
  async matches(allowed: readonly Hand[], cond: Condition, signal: AbortSignal): Promise<boolean> {
    for (const hand of allowed) {
      const d = this.drivers.get(hand);
      if (d && (await d.matches(cond, signal))) return true;
    }
    return false;
  }

  async glance(allowed: readonly Hand[], signal: AbortSignal): Promise<string> {
    const parts: string[] = [];
    for (const hand of allowed) {
      const d = this.drivers.get(hand);
      if (d) parts.push(`[${hand}] ${(await d.glance(signal)).slice(0, 4000)}`);
    }
    return parts.join('\n');
  }
}
