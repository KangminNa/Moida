import type { Hand, Mode } from './permits';

// 손: 브라우저(H2) · 파일 · 셸(터미널, H3) · 데스크톱(H4).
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
  /** 인자에 따라 모드가 달라지는 동작 (셸: 읽기 목록의 명령이면 read). 없으면 mode */
  modeOf?(args: Readonly<Record<string, unknown>>): Mode;
  /** 동작의 대상 (사이트 주소 · 경로 · 앱 이름). 없으면 null: 손 전체 권한이 있어야 한다 */
  target(args: Readonly<Record<string, unknown>>): string | null;
  /**
   * 사람이 그 컴퓨터 화면에서 눌러야 하는가 (보내기 · 지우기 · 결제 · 그런 이름의 단추).
   * true면 실행 전에 Confirm에 묻는다. 서버 · Moda가 풀 길은 없다. 셸은 명령을 격리할 수 있는지까지 본다
   */
  confirm(
    args: Readonly<Record<string, unknown>>,
    at?: Pick<VerbContext, 'allows' | 'chat'>,
  ): boolean | Promise<boolean>;
  /** 확인을 기다린다는 알림의 한 줄 (서버에도 간다). 없으면 단계 이름 */
  describe?(args: Readonly<Record<string, unknown>>): string;
  /** 확인 창에 보일 전체 (describe는 짧은 한 줄이라 잘릴 수 있다) */
  detail?(args: Readonly<Record<string, unknown>>): ConfirmDetail;
  /** 실행. 결과는 사건에 2KB로 줄여 실린다. 못 하면 HandError(까닭) */
  run(args: Readonly<Record<string, unknown>>, ctx: VerbContext): Promise<unknown>;
  /** 한 번 하면 다시 하지 않는다 (retries를 쓰지 않는다): 도중에 끊긴 긴 일을 처음부터 하면 같은 메시지가 두 번 간다 (V1) */
  readonly once?: true;
  /**
   * 허락받은 남이 시킨 일에서는 하지 않는다 (O5b): 이 컴퓨터의 AI 로그인을 쓰거나, 주인의 파일 · 명령을 스크립트 밖에 남긴다.
   * 서버의 ScriptGate도 같은 동작을 막는다
   */
  readonly ownerOnly?: true;
  /** 미리 보기 모드(H4h): 손대지 않고 대상만 화면에 표시한다. 없으면 표시 없이 건너뛴다 */
  show?(args: Readonly<Record<string, unknown>>, ctx: VerbContext): Promise<unknown>;
}

/** 동작 하나를 돌리는 동안 손이 core에 묻는 것 */
export interface VerbContext {
  /** 서면 바로 멈춘다 */
  readonly signal: AbortSignal;
  /** 이 동작을 돌리는 스크립트 (올리기가 서버에 어느 일의 파일인지 밝힐 때, H3b) */
  readonly scriptId: string;
  /** 이 스크립트를 시킨 대화. 모르면 일이나 스크립트 하나 (Windows의 셸이 대화마다 한 번 묻는다) */
  readonly chat?: string;
  /** 이 동작을 그 컴퓨터의 사람이 확인 창에서 허락했다 (묻지 않고 도는 동작이면 없다) */
  readonly confirmed?: boolean;
  /**
   * 이 대상(사이트 · 경로 · 앱)으로 가도 되는가: 스크립트 범위와 권한 둘 다 (동작 중에 생긴 이동 · 새 창 ·
   * 링크를 따라간 실제 경로 · 옮길 곳). 손을 안 주면 이 동작의 손, 모드를 안 주면 read
   */
  allows(target: string, mode?: Mode, hand?: Hand): boolean;
  /**
   * 브라우저 창의 지금 주소가 스크립트의 sites 안인가 (H4f). sites가 비면 브라우저 전체라 늘 true,
   * sites가 있는데 주소를 모르면(null) false
   */
  site(url: string | null): boolean;
  /** 이 파일을 읽어도 된다고 사람이 권한을 주었는가. 스크립트의 범위는 보지 않는다: 페이지에 올릴 파일은 할 일에 적힌 것만이고 늘 묻는다 */
  file?(path: string): boolean;
  /** 실행 중에야 알게 된 위험(단추 이름 · 폼 제출)을 그 컴퓨터의 사람에게 묻는다. 거절이면 false */
  ask(summary: string, detail?: ConfirmDetail, later?: LaterPress): Promise<boolean>;
  /** 사람이 이미 이 글을 이 상대에게 보내라고 눌렀나 (지켜보는 대화의 답, V5b). 앱 안에서만 준다 */
  sends?(to: string, text: string): boolean;
  /** 화면을 보는 모델이 한 턴 생각했다 (desktop.do, V1): 지금 무엇을 왜 하는지 한 줄. 앱의 작업 중 표시와 서버의 사건으로 */
  turn?(info: { readonly say: string; readonly steps: number }): void;
  /** 배경 창 모드 (스크립트의 background, 없으면 auto, docs/허브.md 5i) */
  readonly background?: 'auto' | 'on' | 'off';
}

/**
 * 손이 못 한 까닭 (step.fail의 code). 공통 약속이라 Moda는 OS · 손을 몰라도 된다 (docs/허브.md 10장).
 * not_found · ambiguous · stale_target · timeout은 다시 해 보거나 L2에게, secure · login_needed는 사람에게(물음),
 * out_of_scope는 끝, declined는 멈춤, no_hand는 그 컴퓨터에 그 손이 없음(브라우저 · git 같은 프로그램).
 * 파일 · 셸(H3): not_text(글이 아닌 파일) · exists(만들려는 곳에 이미 있음) · too_large · exit_nonzero(명령의 종료 코드)
 * 올리기 · 내려받기 · 오래 도는 명령(H3b): expired(서버의 파일이 지났거나 일이 끝남) · hash_mismatch(받은 파일이 깨짐) ·
 * proc_limit(오래 도는 명령이 이미 셋) · no_proc(그런 명령이 없음)
 * 데스크톱(H4): human_input(사람이 마우스를 움직이거나 다른 창을 앞으로 가져왔다. 멈추고 Moda에게 묻는다) ·
 * os_permission(macOS의 손쉬운 사용 · 화면 기록 권한이 꺼져 있다. 그 컴퓨터의 사람이 허브 앱에서 켠다, H4b) ·
 * own_console(로그인한 Moida 서버의 화면. 권한 · 승인은 사람이 직접 누른다) ·
 * needs_front(배경 창 모드에서 창을 앞으로 가져와야만 되는 동작. 데스크톱 손이 스스로 가져와 다시 하고, background=on일 때만 Moda에게 간다, 5i) ·
 * locked(화면이 잠겨 있다. 이미 이어진 Chrome의 일만 되고, 나머지는 잠금을 풀면 한다, 8r장)
 */
export type HandFailCode =
  | 'not_found'
  | 'ambiguous'
  | 'stale_target'
  | 'timeout'
  | 'secure'
  | 'login_needed'
  | 'out_of_scope'
  | 'declined'
  | 'no_hand'
  | 'not_text'
  | 'exists'
  | 'too_large'
  | 'exit_nonzero'
  | 'expired'
  | 'hash_mismatch'
  | 'proc_limit'
  | 'no_proc'
  | 'human_input'
  | 'os_permission'
  | 'needs_front'
  | 'locked'
  | 'own_console';

export class HandError extends Error {
  /** output: 못 했어도 결과에 남길 것 (셸의 종료 코드 · 출력) */
  constructor(
    readonly code: HandFailCode,
    message: string,
    readonly output?: unknown,
  ) {
    super(message);
  }
}

export interface HandDriver {
  readonly name: Hand;
  readonly verbs: Readonly<Record<string, Verb>>;
  /** 지금 상태가 조건에 맞는가 */
  matches(cond: Condition, signal: AbortSignal, scriptId: string): Promise<boolean>;
  /** L2에게 줄 지금 화면의 짧은 요약 (접근성 표 · 주소 · 고른 것). 비밀번호 칸은 넣지 않는다 (원칙 8) */
  glance(signal: AbortSignal, scriptId: string): Promise<string>;
  /** 이 손을 쓴 스크립트가 끝났다. 사본의 일은 나란히 돌아서 기억을 스크립트마다 둔다 */
  settle?(scriptId: string): void;
  /** 화면을 다른 작업이 넘겨받는다: 앞 작업이 본 화면을 버린다 */
  handover?(): void;
  /** 앱 화면에 보일 지금 화면 (JPEG data URL, 48KB까지). 없으면 null */
  thumb?(): Promise<string | null>;
}

export interface ConfirmDetail {
  readonly title: string;
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  /** 맞는지 묻는 아이콘만 찍은 JPEG (base64). 있으면 답이 아니요 · 맞아요가 된다 */
  readonly icon?: string;
}

/** 직접 연결한 페이지의 단추 하나: 멈춰 두었다가 화면이 그대로면 누른다 (page/page-later.ts) */
export interface LaterPress {
  /** Chrome이 탭에 붙인 번호 */
  readonly tab: string;
  readonly url: string;
  readonly button: string;
  /** 쓴 칸의 이름 · 쓴 글 · 그 칸의 값 */
  readonly wrote: readonly { readonly name: string; readonly text: string; readonly now: string }[];
  readonly photo: () => Promise<string | null>;
}

/** 이 컴퓨터의 Moda가 물었으면 그 일과 대화 */
export interface AskedFrom {
  readonly taskId: string;
  readonly chatId: string;
}

/**
 * 확인 하나. what은 손이 화면에서 본 것(단추 이름 · 폼 제출) 또는 동작의 한 줄,
 * target은 사이트 · 경로, goal은 Moda가 쓴 스크립트의 목표. L2의 말은 싣지 않는다
 */
export interface ConfirmQuestion {
  readonly hand: Hand;
  readonly verb: string;
  readonly what: string;
  /** 이 컴퓨터의 확인 창에만 보이는 자르지 않은 글 (셸의 명령 · 입력). 서버로 가지 않는다 */
  readonly detail?: ConfirmDetail;
  readonly target: string | null;
  readonly goal: string;
  /** 아무도 답하지 않으면 나중에 누를 수 있는 단추 (8r장). 서버로 가지 않는다 */
  readonly later?: LaterPress;
  /** Moda가 이해한 목적 한 줄 (desktop.do의 aim, G1). 정하지 않았으면 없다 */
  readonly aim?: string | null;
  /** 허락받아 시킨 사람 (O5b). 이 컴퓨터의 주인이 시켰으면 없다 */
  readonly by?: string;
}

/**
 * 확인의 답: true(사람이 누름) · false(사람이 막음) · 'timeout'(시간이 지남, 그 컴퓨터에 사람이 없었다, H3c).
 * 'timeout'도 거절이다 (원칙 7). 다만 Moda에게 "나중에 다시 해 볼 수 있다"로 다르게 알린다 (unconfirmed)
 */
export type ConfirmAnswer = boolean | 'timeout';

/** 사람에게 묻는 창 (허브 앱 화면이 띄운다). 시간이 지나면 'timeout': 거절 (원칙 7) */
export interface Confirm {
  /** 'held'는 시간이 지났고 앱이 그 자리에 멈춰 두었다는 뜻이다 (auto/held-sends.ts) */
  ask(question: ConfirmQuestion, from?: AskedFrom): Promise<ConfirmAnswer | 'held'>;
  /** 화면이 잠겨 있어 하지 못하고 끝났다. 잠금을 풀면 그 대화에 이어서 시킨다 */
  blocked?(from: AskedFrom, goal: string): void;
  /** 답을 기다리는 시간 (confirm.wait의 until). 모르면 없음 */
  readonly waitMs?: number;
}

/** 확인 창이 없으면 늘 거절 (core만 돌 때) */
export const NO_CONFIRM: Confirm = { ask: async () => false };

/** 동작의 모드: 인자에 따라 다르면 그것으로 */
export function modeOf(verb: Verb, args: Readonly<Record<string, unknown>>): Mode {
  return verb.modeOf?.(args) ?? verb.mode;
}

/** 이름 바닥: 동작 · 단추 이름이 이러면 손이 무엇이라 하든 확인한다 (Freefall) */
export const DANGEROUS =
  /(^|[._])(send|delete|remove|pay|purchase|buy|submit|transfer|erase|format)($|[._])/;

/** 화면의 단추 · 링크 이름의 바닥 (영어는 단어, 한국어는 들어 있으면). 손이 실행 중에 보고 ctx.ask로 묻는다 */
export const DANGEROUS_NAME =
  /\b(send|delete|remove|pay|purchase|buy|submit|transfer|erase|order|checkout|unsubscribe|merge|publish|deploy|approve|release|invite|grant access)\b|^allow\b|^post$|보내기|전송|삭제|지우기|결제|구매|주문|제출|송금|이체|탈퇴|승인|병합|머지|배포|발행|발송|초대|허용|게시(?![판글물])/i;

export class Hands {
  private readonly drivers = new Map<Hand, HandDriver>();
  /** 도는 스크립트마다 움직인 손 (마지막 것이 끝). 앱 화면의 그림은 이 손들의 것 */
  private readonly acting = new Map<string, Set<Hand>>();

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

  /** 동작 하나. 돌리면 그 손이 지금 움직이는 손이 된다 (thumb) */
  verb(hand: Hand, verb: string): Verb | null {
    const v = this.drivers.get(hand)?.verbs[verb];
    if (!v) return null;
    return {
      ...v,
      run: (args, ctx) => {
        const used = this.acting.get(ctx.scriptId) ?? new Set();
        used.delete(hand);
        this.acting.set(ctx.scriptId, used.add(hand));
        return v.run(args, ctx);
      },
    };
  }

  /** L2에게 보일 쓸 수 있는 동작 목록 (손.동작) */
  catalog(allowed: readonly Hand[]): string[] {
    const out: string[] = [];
    for (const hand of allowed) {
      const d = this.drivers.get(hand);
      if (!d) continue;
      for (const [name, v] of Object.entries(d.verbs))
        out.push(`${hand}.${name} (${v.modeOf ? 'read · write' : v.mode})`);
    }
    return out;
  }

  /** 고른 손 가운데 하나라도 조건에 맞는가 (손마다 자기가 아는 칸만 본다) */
  async matches(
    allowed: readonly Hand[],
    cond: Condition,
    signal: AbortSignal,
    scriptId: string,
  ): Promise<boolean> {
    for (const hand of allowed) {
      const d = this.drivers.get(hand);
      if (d && (await d.matches(cond, signal, scriptId))) return true;
    }
    return false;
  }

  /** 앱 화면에 보일 지금 화면: 지금 움직이는 손의 그림. 그 손이 그림을 못 내면(파일 · 셸) 없음.
   *  아직 움직인 손이 없으면 그림을 낼 수 있는 첫 손 */
  async thumb(): Promise<string | null> {
    // 나란히 도는 스크립트 가운데 화면을 쓰는 것의 그림. 저마다 마지막으로 움직인 손을 본다
    const now = [...this.acting.values()].flatMap((used) => [...used].at(-1) ?? []);
    const shown = now.length > 0 ? now : [...this.drivers.keys()];
    for (const hand of shown) {
      const d = this.drivers.get(hand);
      if (!d) continue;
      const image = await d.thumb?.().catch(() => null);
      if (image) return image;
    }
    return null;
  }

  /** 스크립트가 끝났다: 그 스크립트가 쓴 손만 정리한다 (다른 스크립트가 다른 손을 쓰는 중일 수 있다) */
  settle(scriptId: string): void {
    const used = this.acting.get(scriptId) ?? [];
    this.acting.delete(scriptId);
    for (const hand of used) this.drivers.get(hand)?.settle?.(scriptId);
  }

  /** 화면이 다른 작업에 넘어갔다 */
  handover(): void {
    for (const d of this.drivers.values()) d.handover?.();
  }

  async glance(allowed: readonly Hand[], signal: AbortSignal, scriptId: string): Promise<string> {
    const parts: string[] = [];
    for (const hand of allowed) {
      const d = this.drivers.get(hand);
      if (d) parts.push(`[${hand}] ${(await d.glance(signal, scriptId)).slice(0, 4000)}`);
    }
    return parts.join('\n');
  }
}
