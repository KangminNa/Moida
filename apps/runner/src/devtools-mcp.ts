import type { Job } from './job';

// Chrome DevTools MCP (Moida 2 S3, docs/운영.md 8.3 · D7): 테스트 에이전트 · 개발 에이전트가 칸 안의 테스트 브라우저로
// 콘솔 · 네트워크 · 성능을 본다. 칸(셸 있는 일)에서만, 로그인 없는 빈 브라우저(--isolated --headless)라 비밀값이 없다.
// 로그인된 서버 브라우저에는 붙이지 않는다: 네트워크 요청의 머리글에 쿠키가 보여서다 (원칙 8, 로그인 탭은 CDP 관문의 Playwright MCP만).
// 패키지(chrome-devtools-mcp)는 러너에 들어 있지 않다: 칸 이미지에 넣고 MOIDA_DEVTOOLS_MCP에 그 cli 파일 경로를 적으면 켜진다
export class DevtoolsMcp {
  static readonly SERVER = 'devtools';
  static readonly ENV = 'MOIDA_DEVTOOLS_MCP';

  private constructor(private readonly cli: string) {}

  /** 칸의 일이고 작업 토큰이 있고 패키지 경로가 있을 때만 */
  static for(job: Job, env: NodeJS.ProcessEnv = process.env): DevtoolsMcp | null {
    const cli = env[DevtoolsMcp.ENV]?.trim();
    if (!cli || !job.sandboxed || job.runToken === null) return null;
    return new DevtoolsMcp(cli);
  }

  /** MCP 서버를 띄울 실행 파일: 러너와 같은 node */
  get command(): string {
    return process.execPath;
  }

  get args(): readonly string[] {
    return [this.cli, '--headless', '--isolated'];
  }
}
