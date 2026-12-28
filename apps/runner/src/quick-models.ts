import type { AiLogins } from './ai-login';
import { AppLive } from './app-live';
import { HubFastPick } from './hub-fast-pick';
import type { Job } from './job';
import { JobContext } from './job-context';
import type { MoidaServer } from './moida-server';
import { PromptPack } from './prompt-pack';
import type { RunLog } from './redactor';
import type { RunnerConfig } from './runner-config';
import { SessionChooser } from './session-chooser';
import type { Spent } from './spent';

// Moda를 띄우기 전에 빠른 모델이 하는 짧은 생각들 (claude가 있는 러너만): 짧게 끝낼 일인지(T8d) · 볼 지난 세션(C5a)
export class QuickModels {
  readonly fastPick: HubFastPick;
  readonly chooser: SessionChooser;
  /** 빠른 길을 지나온 일이 언제 시작했고 무엇을 알아냈나 */
  private readonly started = new WeakMap<Job, { began: number; past: boolean; spent: Spent }>();

  constructor(
    server: Pick<MoidaServer, 'live'>,
    logins: Pick<AiLogins, 'aiLogin'>,
    private readonly config: Pick<RunnerConfig, 'skillsDir' | 'tellApp'>,
    private readonly log: Pick<RunLog, 'info'>,
  ) {
    const prompts = PromptPack.read(config.skillsDir);
    this.fastPick = new HubFastPick(logins, prompts, log);
    this.chooser = new SessionChooser(
      {
        aiLogin: (tool, stop) => logins.aiLogin(tool, stop),
        live: (...said) => server.live(...said),
      },
      prompts,
    );
  }

  /** 짧게 끝낼 일이면 답, 아니면 Moda가 할 일 (해 본 것이 있으면 넘김 글을 붙여) */
  async before(
    job: Job,
    mcpUrl: string,
    stop: AbortSignal,
  ): Promise<{ answer: string } | { job: Job }> {
    const began = Date.now();
    const { answer, brief, past, spent } = await this.fastPick.before(job, mcpUrl, stop);
    if (answer !== null) {
      this.tell(job, began, spent);
      return { answer };
    }
    const next = brief === null ? job : job.withBrief(brief);
    this.started.set(next, { began, past, spent });
    return { job: next };
  }

  /** 큰 일 앞에서만: 필요하면 볼 지난 세션을 골라 붙인다. 걸린 시간을 남긴다 */
  async context(job: Job, mcpUrl: string, stop: AbortSignal): Promise<Job> {
    const now = Date.now();
    const { began, past, spent } = this.started.get(job) ?? { began: now, past: true, spent: {} };
    const given = await JobContext.withRules(job, mcpUrl, stop, this.chooser, past);
    if (job.chat) this.log.info(`${job.taskId}: 지난 세션 고르기 ${Date.now() - now}ms`);
    this.tell(job, began, spent);
    return given;
  }

  /** 앱에 준비한 시간을 알린다. 그 사이 화면에서 한 일은 뺀다 */
  private tell(job: Job, began: number, spent: Spent): void {
    const { tellApp } = this.config;
    if (!tellApp || !job.chat) return;
    const used = Object.values(spent).reduce((sum, ms) => sum + ms, 0);
    const ready = Math.max(0, Date.now() - began - used);
    AppLive.ready(job, { ...spent, ready }, tellApp);
  }
}
