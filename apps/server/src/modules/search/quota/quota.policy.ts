// 쓸 수 있는 횟수의 셈 (docs/검색.md 13b, 2026-12-04 사용자 결정): 가입하면 처음 free_total번 무료, 다 쓰면 주마다 weekly번.
// 무료를 먼저 쓴다. 주는 월요일 0시(Asia/Seoul, 서머타임 없는 UTC+9)에 다시 찬다. 한 번 = 글을 받은 검색 하나 (uses 한 줄),
// 같은 사람 · 같은 질문 열쇠 · 같은 주는 한 번만. 쓰는 중인 글 일(writing)도 미리 센다: 동시에 여러 질문으로 한도를 넘지 못하게

/** 세는 데 쓰는 수 */
export interface QuotaCounts {
  /** 지금까지 무료로 쓴 수 */
  readonly freeUsed: number;
  /** 이번 주에 주마다 몫으로 쓴 수 */
  readonly weekUsed: number;
  /** 아직 끝나지 않은 그 사람의 글 일 (몫을 미리 잡는다) */
  readonly pending: number;
}

/** 공간의 횟수 설정 */
export interface QuotaNumbers {
  readonly freeTotal: number;
  readonly weekly: number;
  readonly spaceDaily: number;
  /** 구독 메일의 회차를 승인 없이 보내는가 (docs/검색.md 13d, 원칙 7의 예외) */
  readonly lettersAuto: boolean;
  /** 사람마다 살아 있는 구독 수 (요청 글은 세지 않는다) */
  readonly subscriptionsMax: number;
  /** 공간의 하루 수집 수 (매일 수집은 80%까지, 나머지는 요청 글) */
  readonly collectsDaily: number;
  /** 사람마다 끝나지 않은 요청 글 수 */
  readonly requestsOpen: number;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳 (남은 횟수 · 주 경계)
export class QuotaRules {
  /** 줄이 없는 공간의 기본값 */
  static readonly DEFAULTS: QuotaNumbers = {
    freeTotal: 10,
    weekly: 3,
    spaceDaily: 100,
    lettersAuto: false,
    subscriptionsMax: 1,
    collectsDaily: 30,
    requestsOpen: 3,
  };
  /** 글 일이 끝나기를 기다리는 한도: 지나면 failed로 본다 (미리 잡은 몫도 풀린다) */
  static readonly WRITE_MS = 10 * 60_000;
  private static readonly KST_MS = 9 * 3_600_000;
  private static readonly DAY_MS = 86_400_000;

  /** 이 주의 시작 날 (월요일, Asia/Seoul) 'YYYY-MM-DD' */
  static weekStart(now: Date): string {
    return new Date(QuotaRules.mondayUtc(now)).toISOString().slice(0, 10);
  }

  /** 다음 주가 시작하는 때 (다음 월요일 0시 Asia/Seoul) */
  static resetsAt(now: Date): Date {
    return new Date(QuotaRules.mondayUtc(now) + 7 * QuotaRules.DAY_MS - QuotaRules.KST_MS);
  }

  /** 오늘(Asia/Seoul)이 시작한 때: 공간의 하루 새 글 일 수를 센다 */
  static dayStart(now: Date): Date {
    const local = now.getTime() + QuotaRules.KST_MS;
    return new Date(local - (local % QuotaRules.DAY_MS) - QuotaRules.KST_MS);
  }

  /** 남은 무료 · 이번 주 몫. 미리 잡은 글 일은 무료부터 뺀다 */
  static left(n: QuotaNumbers, c: QuotaCounts): { freeLeft: number; weekLeft: number } {
    const free = Math.max(0, n.freeTotal - c.freeUsed);
    const week = Math.max(0, n.weekly - c.weekUsed);
    const fromFree = Math.min(free, c.pending);
    return { freeLeft: free - fromFree, weekLeft: Math.max(0, week - (c.pending - fromFree)) };
  }

  /** 이번 한 번을 무엇으로 낼까. 남은 것이 없으면 null */
  static payWith(left: { freeLeft: number; weekLeft: number }): 'free' | 'weekly' | null {
    if (left.freeLeft > 0) return 'free';
    return left.weekLeft > 0 ? 'weekly' : null;
  }

  /** 이 주의 월요일 0시(Asia/Seoul)를 UTC 날짜 칸으로 읽은 ms (날짜 글자를 만들 때 쓴다) */
  private static mondayUtc(now: Date): number {
    const local = new Date(now.getTime() + QuotaRules.KST_MS);
    const back = (local.getUTCDay() + 6) % 7;
    return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - back);
  }
}
