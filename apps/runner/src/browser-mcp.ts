import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import type { Job } from './job';

/**
 * 브라우저 작업 하나가 어디서 도는지 (BrowseStage가 browser_job의 답으로 정한다).
 * 사이트 일: 로그인된 프로필(기본 컨텍스트)에서 사이트의 허용 출처만 (둘러보기는 2026-12-06 B4에 없앴다)
 */
export class BrowsePlan {
  constructor(
    /** 사이트 일의 허용 출처 */
    readonly origins: readonly string[],
    /** AI가 단계마다 찍은 화면이 쌓이는 폴더 (Playwright MCP의 --output-dir). 일이 끝나면 러너가 올린다 */
    readonly outputDir: string,
    /**
     * 사이트 일의 CDP 관문 주소 (CdpGate, 2026-11-30): Playwright MCP가 서버 브라우저 대신 여기로 붙어 이 일의 탭만 본다.
     * 관문을 못 연 일이면 null (서버 브라우저에 바로, --allowed-origins)
     */
    readonly gate: string | null = null,
  ) {}
}

// 브라우저 작업(browse)에 붙이는 Playwright MCP (@playwright/mcp, 버전 고정). AI CLI가 서버 브라우저를 움직이는 길이다.
// 서버 브라우저에 CDP로 붙는다 (--cdp-endpoint). 사이트 일은 그 일의 관문(CdpGate)으로 붙어 그 일의 탭만 본다 (2026-11-30).
// 사이트 일로 띄운다 (2차 3단계, 2026-11-14. 둘러보기는 2026-12-06 B4에 없앴다):
//   로그인된 프로필을 그대로 쓰고 사이트의 허용 출처만 요청한다 (관문의 바깥 가로채기. 관문을 못 열면 --allowed-origins).
//     MCP가 끝나도 AI가 채운 탭은 남는다 (시험으로 확인): 러너가 그 탭의 마지막 버튼을 붙잡아 결재 뒤에 누른다
// 허용 출처는 경계가 아니다 (리다이렉트는 막지 못한다). 그래서 브라우저 작업을 맡는 에이전트는 비공개를 읽지 못한다 (서버의 browse 규칙).
// AI가 단계마다 찍은 화면은 --output-dir에 쌓이고 일이 끝나면 러너가 올린다. AI CLI에게 셸은 여전히 없다.
export class BrowserMcp {
  /** AI CLI의 MCP 설정에 쓰는 서버 이름. 격리 검사(ClaudeStream · CodexStream)가 browse 작업에서만 허락한다 */
  static readonly SERVER = 'playwright';
  // Playwright MCP 도구는 모두 준다 (B5b, 2026-12-06: 2026-11-24에 막았던 browser_evaluate · browser_file_upload를 풀었다).
  // 일마다 새 컨텍스트에 그 사이트의 쿠키만 있고(B5a) 요청은 관문이 허용 출처로만 보낸다. 파일은 Playwright가 작업 폴더
  // (AI CLI가 roots로 알린 곳: photos/ · outputs/)와 단계 화면 폴더 밖이면 스스로 거절한다. 원격 Chrome에는 경로가 아니라
  // 내용(50MB까지)을 실어 보낸다
  /**
   * 로그인된 사이트 일에서 AI에게 주지 않는 Moida 도구 (D5, 2026-12-03): 서버가 대신 바깥 주소를 여는 길이다.
   * 로그인된 페이지에서 읽은 값을 주소에 실어 바깥으로 보내지 못하게. 공개 조사는 browser_read · 웹 검색이 있는 다른 일로 맡긴다
   */
  static readonly CLOSED_MOIDA_TOOLS: readonly string[] = ['read_url', 'browser_read'];
  /** 브라우저가 살아 있는지 묻는 시간 */
  static readonly PROBE_MS = 3_000;

  private constructor(
    /** 붙을 CDP 주소: 그 일의 관문, 없으면 서버 브라우저 (MOIDA_BROWSER_URL) */
    readonly endpoint: string,
    readonly plan: BrowsePlan,
  ) {}

  /** 브라우저 작업이고, 이 러너에 브라우저가 있고, 어디서 돌지 정해졌을 때만 (사이트 일은 허용 출처가 있어야 한다) */
  static for(job: Job, browserUrl: string | null): BrowserMcp | null {
    const plan = job.browse;
    if (!job.isBrowse || browserUrl === null || plan === null) return null;
    if (plan.origins.length === 0) return null;
    return new BrowserMcp(plan.gate ?? browserUrl, plan);
  }

  /** 브라우저에 닿는가. 작업을 빌린 뒤 AI CLI를 띄우기 전에 묻는다 (안 되면 돌려준다) */
  static async reachable(
    browserUrl: string | null,
    timeoutMs = BrowserMcp.PROBE_MS,
  ): Promise<boolean> {
    if (browserUrl === null) return false;
    try {
      const res = await fetch(`${browserUrl}/json/version`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      await res.body?.cancel();
      return res.ok;
    } catch {
      return false;
    }
  }

  /** MCP 서버를 띄울 실행 파일: 러너와 같은 node */
  get command(): string {
    return process.execPath;
  }

  /**
   * 로그인된 프로필에서 도는 사이트 일인가 (D5): AI CLI의 웹 검색 · 바깥 MCP 도구 · 바깥 주소를 여는 Moida 도구를 끈다.
   * 그 일의 바깥 길은 모델 API · Moida 서버 · 그 사이트(관문의 허용 출처)뿐이다
   */
  get loggedIn(): boolean {
    return true;
  }

  get args(): readonly string[] {
    const { plan } = this;
    // 관문이 바깥 가로채기(FetchGuard)로 허용 출처를 지킨다 (리다이렉트 · 새 탭 포함). AI 쪽의 Fetch 명령은 관문이 막는다
    const where = plan.gate !== null ? [] : ['--allowed-origins', plan.origins.join(';')];
    // 묶어 보내기 중계(browser-batch-main)가 Playwright MCP를 자식으로 띄운다 (2026-12-10)
    return [
      ...BrowserMcp.loaders(),
      join(__dirname, `browser-batch-main${extname(__filename)}`),
      BrowserMcp.cli(),
      '--cdp-endpoint',
      this.endpoint,
      ...where,
      '--output-dir',
      plan.outputDir,
    ];
  }

  /** 개발 러너(.ts)는 같은 로더로 중계를 띄운다. 컴파일한 러너는 비어 있다 (--test 같은 다른 옵션은 옮기지 않는다) */
  private static loaders(): readonly string[] {
    // AI CLI는 MCP를 작업 폴더에서 띄우므로 패키지 이름은 러너에서 찾은 절대 경로로 바꿔 넘긴다
    const resolve = (name: string): string => createRequire(__filename).resolve(name);
    const argv = process.execArgv;
    const out: string[] = [];
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i] as string;
      const next = argv[i + 1];
      if ((arg === '-r' || arg === '--require') && next !== undefined) {
        out.push('-r', resolve(next));
        i++;
      } else if (arg.startsWith('--require='))
        out.push('-r', resolve(arg.slice('--require='.length)));
    }
    return out;
  }

  /** 패키지가 cli.js를 exports로 열지 않아 package.json의 bin에서 찾는다 */
  private static cli(): string {
    const manifest = createRequire(__filename).resolve('@playwright/mcp/package.json');
    const { bin } = JSON.parse(readFileSync(manifest, 'utf8')) as { bin: Record<string, string> };
    return join(dirname(manifest), bin['playwright-mcp'] ?? 'cli.js');
  }
}
