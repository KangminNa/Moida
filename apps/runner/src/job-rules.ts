import type { Job } from './job';
import type { JobNote } from './job-notes';
import { McpClient } from './mcp-client';
import type { PromptPack } from './prompt-pack';

/**
 * 사람이 지난 세션에서 되풀이해 지적한 것 (docs/세션.md 12장): 대화 일 앞에 규칙 목록으로 붙인다 (틀 context-rules).
 * 모델을 부르지 않고 목록만 읽는다. 늦거나 실패하면(옛 서버) 붙이지 않는다
 */
export class JobRules implements JobNote {
  static readonly WAIT_MS = 3000;

  private constructor(private readonly lines: string) {}

  static async of(job: Job, mcpUrl: string, stop: AbortSignal): Promise<JobRules | null> {
    if (!job.chat || !job.runToken) return null;
    try {
      const body = await new McpClient(mcpUrl, job.runToken).call(
        'session_rules',
        job.workDir ? { cwd: job.workDir } : {},
        0,
        AbortSignal.any([stop, AbortSignal.timeout(JobRules.WAIT_MS)]),
      );
      const rules = body.list('rules').map((r) => `- ${r.text('rule')}`);
      return rules.length ? new JobRules(rules.join('\n')) : null;
    } catch {
      return null;
    }
  }

  part(prompts: PromptPack): string {
    return prompts.fill('context-rules', { lines: this.lines });
  }
}
