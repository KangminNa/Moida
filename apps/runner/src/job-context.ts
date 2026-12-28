import type { Job } from './job';
import type { JobNote } from './job-notes';
import { JobRules } from './job-rules';
import { McpClient } from './mcp-client';
import type { PromptPack } from './prompt-pack';
import { SessionChooser } from './session-chooser';

/**
 * 지난 세션에서 고른 회차 (context 계획 C2, docs/세션.md 10장): 사람의 새 말로 시작하는 대화 일이면
 * CLI를 띄우기 전에 그 작업 토큰으로 session_plan을 한 번 불러 묶음 글(text, 칸 · 예산은 C3b)을 지시문에 붙인다 (틀 context).
 * claude가 있는 러너는 빠른 모델이 먼저 카드를 보고 볼 회차를 고른다(SessionChooser, C5a). 고르지 못하면 서버가 점수로 고른다.
 * 앞 대화(ChatTurn.recent)를 함께 주면 빠른 모델이 "그거"가 무엇인지 풀고, 푼 문장(reading)은 계획에 남아 화면에 보인다 (Q1).
 * 서버가 고른 계획 · 붙인 회차를 남긴다. session_plan이 6초 안에 답이 없거나, 실패하거나, 고른 것이 없으면 아무것도 붙이지 않는다
 */
export class JobContext implements JobNote {
  /** 세션 1,500개에서 2.5초쯤 걸린다 (2026-12-25). 짧으면 세션이 쌓인 뒤로 지난 세션이 말없이 붙지 않는다 */
  static readonly WAIT_MS = 6000;

  /** 빠른 모델이 없는 러너 (claude가 없다): 서버가 점수로 고른다 */
  static readonly PLAIN = {
    context: (job: Job, mcpUrl: string, stop: AbortSignal) =>
      JobContext.withRules(job, mcpUrl, stop, null),
  };

  private constructor(private readonly text: string) {}

  /** 지난 세션의 회차와 되풀이된 지적의 규칙을 나란히 찾아 붙인다 */
  static async withRules(
    job: Job,
    mcpUrl: string,
    stop: AbortSignal,
    chooser: Pick<SessionChooser, 'choose'> | null,
    /** 지난 세션이 필요한가. 필요 없어도 사람이 고정한 회차가 있으면 붙인다 */
    past = true,
  ): Promise<Job> {
    const [given, rules] = await Promise.all([
      past || job.refs.pins.length > 0 ? JobContext.before(job, mcpUrl, stop, chooser) : job,
      JobRules.of(job, mcpUrl, stop),
    ]);
    return rules ? given.withNote(rules) : given;
  }

  /** 붙일 것이 있으면 단락을 더한 같은 일, 아니면 그대로 */
  static async before(
    job: Job,
    mcpUrl: string,
    stop: AbortSignal,
    chooser: Pick<SessionChooser, 'choose'> | null = null,
  ): Promise<Job> {
    if (!job.chat || job.chat.reply || !job.runToken || !job.instruction.trim()) return job;
    const mcp = new McpClient(mcpUrl, job.runToken);
    const chosen = chooser
      ? await chooser.choose(
          {
            request: job.instruction,
            before: job.chat.recent(SessionChooser.BEFORE),
            taskId: job.taskId,
          },
          mcp,
          stop,
        )
      : null;
    try {
      const signal = AbortSignal.any([stop, AbortSignal.timeout(JobContext.WAIT_MS)]);
      const body = await mcp.call(
        'session_plan',
        {
          request: job.instruction.slice(0, 4000),
          for: JobContext.kindOf(job),
          ...(job.workDir ? { cwd: job.workDir } : {}),
          ...(job.refs.pins.length ? { pins: job.refs.pins } : {}),
          ...(chosen ? { chosen: chosen.turns } : {}),
          ...(chosen?.reading ? { reading: chosen.reading } : {}),
        },
        0,
        signal,
      );
      const text = body.optionalText('text')?.trim() ?? '';
      return text ? job.withNote(new JobContext(text)) : job;
    } catch {
      return job;
    }
  }

  /** 묶음 글의 일 종류 (C3b): 일 종류마다 서버가 글자 예산을 다르게 잡는다 */
  static kindOf(job: Job): 'chat' | 'code' | 'browser' {
    return job.isCode ? 'code' : job.isBrowse ? 'browser' : 'chat';
  }

  part(prompts: PromptPack): string {
    return prompts.fill('context', { text: this.text });
  }
}
