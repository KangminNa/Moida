import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import type { BrowsePlan } from './browser-mcp';
import { IntegrationExec } from './integration-exec';

/** browser_run이 쓰는 파일 (BrowseStage의 자리 안): 멈춘 자리 · 호출 기록 */
export type RunFiles = { stopFile: string; logFile: string };

// browser_run을 AI CLI에 붙이는 설정 (2026-11-30, 브라우저 설계 1번 C단계). 사이트 일이 code 모드이고 관문이 열렸을 때만:
// AI CLI가 러너의 browser-run-server를 표준 입출력 MCP로 띄운다 (Playwright MCP와 나란히, 막히면 그쪽으로).
// 실행 파일은 러너와 같은 node. 개발(.ts)에서는 러너처럼 @swc-node/register로, 이미지(.js)에서는 그대로 돈다.
export class BrowserRun {
  /** AI CLI의 MCP 설정에 쓰는 서버 이름. 격리 검사가 browse 작업에서만 허락한다 */
  static readonly SERVER = 'browser_run';

  private constructor(
    private readonly gate: string,
    private readonly steps: string,
    private readonly files: RunFiles,
  ) {}

  /** 사이트 일의 code 모드 · 관문이 있을 때만 */
  static for(plan: BrowsePlan | null): BrowserRun | null {
    if (plan === null || plan.run === null || plan.gate === null) return null;
    return new BrowserRun(plan.gate, plan.outputDir, plan.run);
  }

  get command(): string {
    return process.execPath;
  }

  get args(): readonly string[] {
    const server = join(__dirname, `browser-run-server${extname(__filename)}`);
    const register =
      extname(__filename) === '.ts'
        ? ['-r', createRequire(__filename).resolve('@swc-node/register')]
        : [];
    return [
      ...register,
      server,
      '--gate',
      this.gate,
      '--playwright',
      realpathSync(IntegrationExec.playwrightCore()),
      '--steps',
      this.steps,
      '--stop',
      this.files.stopFile,
      '--log',
      this.files.logFile,
    ];
  }
}
