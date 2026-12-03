import type { Job } from './job';

// Chrome DevTools MCP (Moida 2 S3, docs/운영.md 8.3 · D7): 콘솔 · 네트워크 · 성능을 본다. 두 자리에서 켜진다:
//   칸(셸 있는 일): 칸 안의 로그인 없는 빈 테스트 브라우저(--isolated --headless)라 비밀값이 없다.
//   사이트 일(2026-12-03): 그 일의 CDP 관문(--browser-url)에 Playwright MCP와 함께 붙는다. 관문이 그 일의 탭만 보이고,
//     쿠키 · 저장소를 통째로 읽는 명령을 막고, 네트워크 사건의 쿠키 · 인증 머리글을 가린다 (HeaderScrub, 원칙 8).
//     관리자가 탭을 쥔 동안은 Playwright와 같이 붙잡힌다 (CdpHold). 관문을 못 연 사이트 일에는 붙이지 않는다
// 패키지(chrome-devtools-mcp)는 러너에 들어 있지 않다: 칸 이미지에 넣고 MOIDA_DEVTOOLS_MCP에 그 cli 파일 경로를 적으면 켜진다
export class DevtoolsMcp {
  static readonly SERVER = 'devtools';
  static readonly ENV = 'MOIDA_DEVTOOLS_MCP';
  /**
   * 사이트 일에서 주지 않는 DevTools MCP 도구: 페이지를 움직이거나 스크립트를 돌리는 것.
   * 조작은 Playwright MCP 하나로 (마지막 버튼 멈춤 · 파일 칸 멈춤을 건너뛰지 못하게, 원칙 7). 보기(콘솔 · 네트워크 · 성능)만 남긴다
   */
  static readonly SITE_BLOCKED: readonly string[] = [
    'click',
    'drag',
    'fill',
    'fill_form',
    'hover',
    'press_key',
    'upload_file',
    'handle_dialog',
    'evaluate_script',
    'navigate_page',
    'new_page',
    'close_page',
    'select_page',
    'resize_page',
    'emulate',
  ];

  private constructor(
    private readonly cli: string,
    /** 사이트 일의 CDP 관문 주소. null이면 칸의 빈 테스트 브라우저 */
    private readonly gate: string | null,
  ) {}

  /** 패키지 경로와 작업 토큰이 있고, 칸의 일이거나 관문이 열린 사이트 일일 때만 */
  static for(job: Job, env: NodeJS.ProcessEnv = process.env): DevtoolsMcp | null {
    const cli = env[DevtoolsMcp.ENV]?.trim();
    if (!cli || job.runToken === null) return null;
    if (job.sandboxed) return new DevtoolsMcp(cli, null);
    const plan = job.isBrowse ? job.browse : null;
    if (plan && !plan.explore && plan.gate !== null) return new DevtoolsMcp(cli, plan.gate);
    return null;
  }

  /** MCP 서버를 띄울 실행 파일: 러너와 같은 node */
  get command(): string {
    return process.execPath;
  }

  /** 막는 도구 (칸의 빈 브라우저는 없음) */
  get blocked(): readonly string[] {
    return this.gate === null ? [] : DevtoolsMcp.SITE_BLOCKED;
  }

  get args(): readonly string[] {
    return this.gate === null
      ? [this.cli, '--headless', '--isolated']
      : [this.cli, '--browser-url', this.gate];
  }
}
