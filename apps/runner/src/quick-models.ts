import type { AiLogins } from './ai-login';
import { HubFastPick } from './hub-fast-pick';
import type { Job } from './job';
import { JobContext } from './job-context';
import type { MoidaServer } from './moida-server';
import { PromptPack } from './prompt-pack';
import type { RunLog } from './redactor';
import { SessionChooser } from './session-chooser';

// Moda를 띄우기 전에 빠른 모델이 하는 짧은 생각들 (claude가 있는 러너만): 짧게 끝낼 일인지(T8d) · 볼 지난 세션(C5a)
export class QuickModels {
  readonly fastPick: HubFastPick;
  readonly chooser: SessionChooser;

  constructor(
    server: Pick<MoidaServer, 'live'>,
    logins: Pick<AiLogins, 'aiLogin'>,
    skillsDir: string,
    private readonly log: Pick<RunLog, 'info'>,
  ) {
    const prompts = PromptPack.read(skillsDir);
    this.fastPick = new HubFastPick(logins, prompts, log);
    this.chooser = new SessionChooser(
      {
        aiLogin: (tool, stop) => logins.aiLogin(tool, stop),
        live: (...said) => server.live(...said),
      },
      prompts,
    );
  }

  /** 큰 일 앞에서만: 볼 지난 세션을 골라 붙인다. 걸린 시간을 남긴다 */
  async context(job: Job, mcpUrl: string, stop: AbortSignal): Promise<Job> {
    const began = Date.now();
    const given = await JobContext.withRules(job, mcpUrl, stop, this.chooser);
    if (job.chat) this.log.info(`${job.taskId}: 지난 세션 고르기 ${Date.now() - began}ms`);
    return given;
  }
}
