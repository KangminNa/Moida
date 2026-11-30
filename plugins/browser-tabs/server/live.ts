import { OriginRule } from './origin-rule';

// 지금 도는 사이트 일의 탭 · 사람이 서버 브라우저를 쓰는 중인 사이트 (2026-11-30, 대화 옆 칸 화면 · 사이트 단위 잠금).
// 서버 프로세스의 메모리에만 둔다: 짧게 사는 값이고(몇 분), 서버가 다시 뜨면 러너가 다음 확인(몇 초)에 다시 알린다.
//   사람이 쓰는 중: 콘솔 브라우저 화면을 조작하면(screen/control) 그 탭의 등록 도메인을 HUMAN_MS 동안 "쓰는 중"으로 본다.
//                 그 사이트의 자동 사이트 일은 러너가 기다린다 (browser_tab_pending의 human_busy). "지금 하게 하기"는 YIELD_MS 동안 무시.
//   도는 일의 탭: 러너가 browser_job_live로 알린 일 → 탭 id · 기다림. 대화 옆 칸이 그 일의 탭만 보여 준다 (GET screen/live).

/** 도는 사이트 일 하나의 지금 */
export type LiveJob = {
  taskId: string;
  tabId: string | null;
  url: string | null;
  /** 사람이 쓰는 중이라 기다리는 사이트 (등록 도메인), 아니면 null */
  waiting: string | null;
  waitingSince: number | null;
  done: boolean;
  at: number;
};

export class LiveBrowser {
  /** 마지막 조작 뒤 이만큼은 "사람이 쓰는 중" */
  static readonly HUMAN_MS = 3 * 60_000;
  /** "지금 하게 하기" 뒤 이만큼은 사람이 쓰는 중을 무시한다 */
  static readonly YIELD_MS = 30 * 60_000;
  /** 알림이 이만큼 끊긴 일은 목록에서 뺀다 (러너가 죽었거나 일이 끝났는데 알리지 못했다) */
  static readonly STALE_MS = 2 * 60_000;
  /** 끝난 일은 이만큼 남겨 옆 칸이 마지막 화면을 보이게 한다 */
  static readonly DONE_MS = 30_000;

  private readonly human = new Map<string, { at: number; yieldUntil: number }>();
  private readonly jobs = new Map<string, LiveJob & { space: string }>();

  /** 주소의 등록 도메인 (http(s)가 아니면 null) */
  static domainOf(url: string): string | null {
    if (!URL.canParse(url)) return null;
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return OriginRule.registrable(parsed.hostname).domain || null;
  }

  /** 관리자가 그 사이트의 화면을 조작했다 */
  touch(space: string, domain: string, now = Date.now()): void {
    const key = `${space}|${domain}`;
    const before = this.human.get(key);
    this.human.set(key, { at: now, yieldUntil: before?.yieldUntil ?? 0 });
  }

  /** 사람이 쓰는 중인 사이트들 (지금 하게 하기로 양보한 곳은 빼고) */
  busy(space: string, now = Date.now()): { domain: string; until: number }[] {
    const out: { domain: string; until: number }[] = [];
    for (const [key, use] of this.human) {
      const [s, domain] = key.split('|');
      if (s !== space || !domain) continue;
      const until = use.at + LiveBrowser.HUMAN_MS;
      if (until <= now) {
        if (use.yieldUntil <= now) this.human.delete(key);
        continue;
      }
      if (use.yieldUntil > now) continue;
      out.push({ domain, until });
    }
    return out;
  }

  /** 최근에 사람이 화면을 조작했는가 (콘솔 화면이 새 탭을 따라가지 않는다) */
  recent(space: string, now = Date.now()): boolean {
    for (const [key, use] of this.human)
      if (key.startsWith(`${space}|`) && use.at + LiveBrowser.HUMAN_MS > now) return true;
    return false;
  }

  /** 지금 하게 하기: 그 사이트의 사람이 쓰는 중을 YIELD_MS 동안 무시한다 */
  yieldTo(space: string, domain: string, now = Date.now()): void {
    const key = `${space}|${domain}`;
    const use = this.human.get(key) ?? { at: 0, yieldUntil: 0 };
    this.human.set(key, { at: use.at, yieldUntil: now + LiveBrowser.YIELD_MS });
  }

  /** 러너의 알림을 적는다 */
  report(
    space: string,
    taskId: string,
    patch: { tabId: string | null; url: string | null; waiting: string | null; done: boolean },
    now = Date.now(),
  ): LiveJob {
    const before = this.jobs.get(taskId);
    const waitingSince =
      patch.waiting === null
        ? null
        : before?.waiting === patch.waiting
          ? (before.waitingSince ?? now)
          : now;
    const job = {
      space,
      taskId,
      tabId: patch.tabId ?? before?.tabId ?? null,
      url: patch.url ?? before?.url ?? null,
      waiting: patch.waiting,
      waitingSince,
      done: patch.done,
      at: now,
    };
    this.jobs.set(taskId, job);
    return job;
  }

  /** 공간의 도는 일들 (오래 끊긴 것 · 끝난 지 오래인 것은 지운다) */
  list(space: string, now = Date.now()): LiveJob[] {
    const out: LiveJob[] = [];
    for (const [id, job] of this.jobs) {
      const life = job.done ? LiveBrowser.DONE_MS : LiveBrowser.STALE_MS;
      if (job.at + life <= now) {
        this.jobs.delete(id);
        continue;
      }
      if (job.space !== space) continue;
      const { space: _s, ...rest } = job;
      out.push(rest);
    }
    return out;
  }
}
