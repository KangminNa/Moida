import type { Job } from './job';
import type { JobNote } from './job-notes';
import { McpClient } from './mcp-client';
import type { PromptPack } from './prompt-pack';

/**
 * 지난 세션에서 고른 회차 (context 계획 C2, docs/세션.md 10장): 사람의 새 말로 시작하는 대화 일이면
 * CLI를 띄우기 전에 그 작업 토큰으로 session_plan을 한 번 불러 묶음 글(text, 칸 · 예산은 C3b)을 지시문에 붙인다 (틀 context).
 * 서버가 고른 계획 · 붙인 회차를 남긴다. 2초 안에 답이 없거나, 실패하거나, 고른 것이 없으면 아무것도 붙이지 않는다
 */
export class JobContext implements JobNote {
  static readonly WAIT_MS = 2000;

  private constructor(private readonly text: string) {}

  /** 붙일 것이 있으면 단락을 더한 같은 일, 아니면 그대로 */
  static async before(job: Job, mcpUrl: string, stop: AbortSignal): Promise<Job> {
    if (!job.chat || job.chat.reply || !job.runToken || !job.instruction.trim()) return job;
    try {
      const signal = AbortSignal.any([stop, AbortSignal.timeout(JobContext.WAIT_MS)]);
      const body = await new McpClient(mcpUrl, job.runToken).call(
        'session_plan',
        {
          request: job.instruction.slice(0, 4000),
          for: JobContext.kindOf(job),
          ...(job.workDir ? { cwd: job.workDir } : {}),
          ...(job.refs.pins.length ? { pins: job.refs.pins } : {}),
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
