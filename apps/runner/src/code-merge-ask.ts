import type { Job } from './job';
import { McpClient, ToolRefused } from './mcp-client';
import { MoidaServer } from './moida-server';
import { RunResult } from './progress';
import type { Redactor } from './redactor';
import { RunEnding } from './run-ending';
import type { RunnerConfig } from './runner-config';

/** 연 PR에서 결재에 쓸 것 (code_pull_opened가 준 PR id · 버전과 결재 메모) */
export interface PullApproval {
  readonly pullId: string;
  readonly version: number;
  readonly note: string;
}

/**
 * PR의 머지 결재를 올린다 (작업 토큰으로: 에이전트의 이름이고 approval_actions에 code.pr.merge가 있어야 한다).
 * CodeStage가 결과물을 올린 뒤에 부른다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 결재 요청 하나를 보내는 한 곳
export class CodeMergeAsk {
  static readonly ACTION = 'code.pr.merge';
  static readonly TARGET = 'pull_request';

  /** 올리면 null (작업은 결재 대기가 된다), 못 올리면 실패로 끝낼 그 끝 */
  static async send(
    job: Job,
    config: RunnerConfig,
    approval: PullApproval,
    redactor: Redactor,
  ): Promise<RunEnding | null> {
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));
    if (!job.runToken) return failed('작업 토큰이 없어 결재를 올리지 못했어요');
    const asAgent = new MoidaServer(new McpClient(config.mcpUrl, job.runToken));
    try {
      await asAgent.requestApproval({
        requestId: `code-merge:${job.taskId}:${approval.version}`,
        action: CodeMergeAsk.ACTION,
        targetKind: CodeMergeAsk.TARGET,
        targetId: approval.pullId,
        targetVersion: approval.version,
        note: approval.note,
      });
      return null;
    } catch (error) {
      if (error instanceof ToolRefused)
        return failed(
          `PR을 열었지만 결재를 올리지 못했어요: ${error.message} (에이전트의 결재 동작에 ${CodeMergeAsk.ACTION}가 있어야 해요)`,
        );
      return failed(`PR을 열었지만 결재를 올리지 못했어요: ${(error as Error).message}`);
    }
  }
}
