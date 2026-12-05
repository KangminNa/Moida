// 지금 도는 브라우저 일의 탭과 그 탭의 주인 (2026-11-30 대화 옆 칸 화면, 2026-12-03 탭 주인 하나, docs/운영.md 8.3).
// 서버 프로세스의 메모리에만 둔다: 짧게 사는 값이고(몇 분), 서버가 다시 뜨면 러너가 다음 확인(몇 초)에 다시 알린다.
//   도는 일의 탭: 러너가 browser_job_live로 알린 일 → 탭 id. 대화 옆 칸이 그 일의 탭만 보여 준다 (GET screen/live).
//   탭의 주인은 하나다: 일(task) 또는 관리자(me).
//     관리자가 그 일의 탭을 조작하거나(screen/control) [내가 하기](screen/owner me)를 누르면 OWN_MS 동안 관리자의 것이다.
//     러너는 browser_job_live의 답(held)을 보고 관문(CdpGate)에서 AI의 다음 명령을 붙잡는다.
//     [돌려주기](screen/owner task)나 기한이 지나면 일의 것으로 돌아가고, AI는 화면을 다시 읽고 이어 간다.
//   같이 하기로 멈춘 일(help)은 관리자의 것이다: 그 탭을 남겨 두고 결재 기한(HELP_MS) 동안 옆 칸에 남긴다.
//     돌려주기는 같이 하기 카드의 결정(이어서 하기)이다: 같은 작업이 그 탭으로 다시 온다.
//   예전의 사이트 단위 "사람 우선 3분" · 지금 하게 하기는 없앴다: 일마다 자기 탭을 쓰고, 사람은 그 탭을 잡아서 끼어든다.
//   바뀔 때마다 기다리는 흘려보내기(GET screen/live/stream)를 깨운다 (changed)
//   지금 단계 (2026-12-05, "일하는 중" 층): 러너의 관문이 명령 이름으로 나눈 단계(읽기 · 보기 · 누르기 · 입력 · 굴리기 · 이동)와
//     누른 자리(CSS px)만 받는다. 입력한 글 · 읽은 글은 오지 않는다 (원칙 8). 일이 처음 알린 때(startedAt)로 걸린 시간을 센다

/** 도는 브라우저 일 하나의 지금 */
export type LiveJob = {
  taskId: string;
  tabId: string | null;
  url: string | null;
  done: boolean;
  /** 같이 하기 결재를 기다린다 (러너가 멈춤, 관리자의 탭, 2026-12-01) */
  help: boolean;
  /** 러너가 이 일의 브라우저를 붙잡을 수 있다 (관문이 있는 사이트 일) */
  canHold: boolean;
  /** 관리자가 탭을 쥔 때가 끝나는 시각 (내가 하기), 아니면 null (일의 탭) */
  holdUntil: number | null;
  /** 지금 단계 (관문이 있는 사이트 일만, 2026-12-05). at은 서버가 받은 때 */
  step: LiveStep | null;
  /** 이 일을 처음 알린 때 */
  startedAt: number;
  at: number;
};

/** 단계의 종류: 관문이 명령 이름으로 나눈다 (러너 cdp-step.ts) */
export type StepKind = 'read' | 'look' | 'click' | 'type' | 'scroll' | 'navigate';

/** 지금 단계 하나 */
export type LiveStep = { kind: StepKind; x: number | null; y: number | null; at: number };

/** 러너가 알리는 것 */
export type LivePatch = {
  tabId: string | null;
  url: string | null;
  done: boolean;
  help: boolean;
  canHold: boolean;
  /** 지난 알림 뒤 명령이 있었으면 그 단계, 없었으면 null (앞의 단계를 그대로 둔다) */
  step: Omit<LiveStep, 'at'> | null;
};

/** 탭의 주인: 일(AI) · 관리자 */
export type TabOwner = 'task' | 'me';

export class LiveBrowser {
  /** 마지막 조작 뒤 이만큼은 콘솔 화면이 새 탭으로 옮기지 않는다 (화면을 뺏지 않는다) */
  static readonly RECENT_MS = 3 * 60_000;
  /** 알림이 이만큼 끊긴 일은 목록에서 뺀다 (러너가 죽었거나 일이 끝났는데 알리지 못했다) */
  static readonly STALE_MS = 2 * 60_000;
  /** 끝난 일은 이만큼 남겨 옆 칸이 마지막 화면을 보이게 한다 */
  static readonly DONE_MS = 30_000;
  /** 같이 하기로 멈춘 일은 결재 기한(30분)만큼 남긴다 */
  static readonly HELP_MS = 30 * 60_000;
  /** 관리자가 탭을 쥐는 때 (지나면 일에게 돌아간다). 조작할 때마다 다시 센다 */
  static readonly OWN_MS = 10 * 60_000;

  /** 공간마다 관리자가 콘솔 화면을 마지막으로 조작한 때 */
  private readonly touched = new Map<string, number>();
  private readonly jobs = new Map<string, LiveJob & { space: string }>();
  /** 바뀜을 기다리는 흘려보내기들 */
  private readonly waiters = new Set<() => void>();

  /** 다음 바뀜까지 기다린다 (끊기면 바로) */
  changed(signal: AbortSignal, timeoutMs: number): Promise<void> {
    return new Promise((done) => {
      const finish = () => {
        clearTimeout(timer);
        this.waiters.delete(finish);
        signal.removeEventListener('abort', finish);
        done();
      };
      const timer = setTimeout(finish, timeoutMs);
      this.waiters.add(finish);
      signal.addEventListener('abort', finish, { once: true });
    });
  }

  private bump(): void {
    for (const wake of [...this.waiters]) wake();
  }

  /**
   * 관리자가 콘솔 화면의 탭을 조작했다. 그 탭이 도는 일의 탭이면 관리자가 그 탭을 쥔다 (내가 누르면 내가 잡는다).
   * 쥔 일이 있으면 그 일
   */
  touch(space: string, tabId: string, now = Date.now()): LiveJob | null {
    this.touched.set(space, now);
    const job = [...this.jobs.values()].find(
      (j) => j.space === space && j.tabId === tabId && LiveBrowser.takeable(j),
    );
    if (!job) return null;
    const was = LiveBrowser.held(job, now);
    job.holdUntil = now + LiveBrowser.OWN_MS;
    if (!was) this.bump();
    return job;
  }

  /** 최근에 관리자가 화면을 조작했는가 (콘솔 화면이 새 탭을 따라가지 않는다) */
  recent(space: string, now = Date.now()): boolean {
    const at = this.touched.get(space);
    return at !== undefined && at + LiveBrowser.RECENT_MS > now;
  }

  /** 러너의 알림을 적는다. 관리자가 쥔 때는 러너가 바꾸지 못한다 (끝나거나 같이 하기로 멈추면 풀린다) */
  report(space: string, taskId: string, patch: LivePatch, now = Date.now()): LiveJob {
    const before = this.jobs.get(taskId);
    const stopped = patch.done || patch.help;
    const job = {
      space,
      taskId,
      tabId: patch.tabId ?? before?.tabId ?? null,
      url: patch.url ?? before?.url ?? null,
      done: patch.done,
      help: patch.help,
      canHold: patch.canHold,
      holdUntil: stopped ? null : (before?.holdUntil ?? null),
      step: patch.step ? { ...patch.step, at: now } : (before?.step ?? null),
      startedAt: before?.startedAt ?? now,
      at: now,
    };
    this.jobs.set(taskId, job);
    if (!before || LiveBrowser.shown(before) !== LiveBrowser.shown(job)) this.bump();
    return job;
  }

  /**
   * 탭의 주인을 바꾼다: me(내가 하기) · task(돌려주기). 그 공간의 도는 일이고 관문이 있을 때만: 아니면 null.
   * 관리자가 쥔 동안 러너는 AI의 브라우저 명령을 붙잡는다
   */
  own(space: string, taskId: string, owner: TabOwner, now = Date.now()): LiveJob | null {
    const job = this.jobs.get(taskId);
    if (!job || job.space !== space || !LiveBrowser.takeable(job)) return null;
    job.holdUntil = owner === 'me' ? now + LiveBrowser.OWN_MS : null;
    this.bump();
    return job;
  }

  /** 탭의 주인 (같이 하기로 멈춘 일은 관리자의 것) */
  static owner(job: LiveJob, now = Date.now()): TabOwner {
    return job.help || LiveBrowser.held(job, now) ? 'me' : 'task';
  }

  /** 관리자가 쥐고 있는가 (기한이 지나면 아니다) */
  static held(job: LiveJob, now = Date.now()): boolean {
    return job.holdUntil !== null && job.holdUntil > now;
  }

  /** 관리자가 쥐었다 놓을 수 있는 일: 도는 중이고 관문이 있다 */
  private static takeable(job: LiveJob): boolean {
    return !job.done && !job.help && job.canHold;
  }

  /** 옆 칸에 보이는 값이 바뀌었는가를 볼 글자 (탭 · 주소 · 끝남 · 같이 하기 · 쥠 · 단계) */
  private static shown(job: LiveJob): string {
    const step = job.step ? `${job.step.kind}:${job.step.x}:${job.step.y}` : '';
    return [job.tabId, job.url, job.done, job.help, job.canHold, job.holdUntil, step].join('|');
  }

  /** 공간의 도는 일들 (오래 끊긴 것 · 끝난 지 오래인 것은 지운다) */
  list(space: string, now = Date.now()): LiveJob[] {
    const out: LiveJob[] = [];
    for (const [id, job] of this.jobs) {
      const life = job.help
        ? LiveBrowser.HELP_MS
        : job.done
          ? LiveBrowser.DONE_MS
          : LiveBrowser.STALE_MS;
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
