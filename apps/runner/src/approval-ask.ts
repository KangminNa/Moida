import type { AskedApproval } from './browse-login';
import { AccessDenied, McpClient, ServerUnreachable, ToolRefused } from './mcp-client';
import { MoidaServer } from './moida-server';
import { RunResult } from './progress';
import type { Redactor } from './redactor';
import { RunEnding } from './run-ending';

// 러너가 준비한 결재를 작업 토큰으로(에이전트의 이름으로) 올린다 (BrowseStage에서 뗌, 2026-11-30).
// 결재는 AI가 아니라 러너가 올린다: 지문 · 화면 · 탭이 있어야 승인 뒤에 같은 것을 확인할 수 있다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 한 동작. BrowseStage가 쓴다
export class ApprovalAsk {
  /** 올리면 null, 못 올리면 실패로 끝낼 그 끝 */
  static async raise(
    mcpUrl: string,
    runToken: string | null,
    asked: AskedApproval,
    redactor: Redactor,
  ): Promise<RunEnding | null> {
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));
    if (!runToken) return failed('작업 토큰이 없어 결재를 올리지 못했어요');
    const asAgent = new MoidaServer(new McpClient(mcpUrl, runToken));
    try {
      await asAgent.requestApproval(asked);
      return null;
    } catch (error) {
      // 작업 토큰은 임대가 끝나거나 다른 실행이 맡으면 죽는다(401). 기기 토큰이 아니라서 러너를 멈출 일이 아니다
      if (error instanceof AccessDenied) return RunEnding.over();
      if (!(error instanceof ToolRefused || error instanceof ServerUnreachable)) throw error;
      const hint =
        error instanceof ToolRefused
          ? ` (에이전트의 결재 동작에 ${asked.action}가 있어야 해요)`
          : '';
      return failed(`결재를 올리지 못했어요: ${error.message}${hint}`);
    }
  }
}
