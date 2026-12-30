import { realpath } from 'node:fs/promises';
import { BrowserMcp } from './browser-mcp';
import { CliRuntime } from './cli-runtime';
import { CodexStream } from './codex-stream';
import { DevtoolsMcp } from './devtools-mcp';
import type { ExternalMcp } from './external-mcp';

/** 일마다 만드는 Codex의 설정 파일 (까닭은 CodexCli의 머리 주석) */
// biome-ignore lint/complexity/noStaticOnlyClass: 설정 파일 하나의 모양을 한곳에
export class CodexConfig {
  static readonly TOKEN_ENV = 'MOIDA_RUN_TOKEN';
  /** Moida가 아닌 MCP 서버의 도구를 부를 수 있게 (붙일지와 끌 도구는 이미 정해졌다) */
  private static readonly APPROVED = 'default_tools_approval_mode = "approve"';

  /** model_reasoning_effort가 받는 값. 모르는 값은 쓰지 않고 CLI의 기본으로 (서버 AgentRuntime과 같다) */
  static readonly EFFORTS: readonly string[] = ['low', 'medium', 'high'];

  /**
   * CODEX_HOME/config.toml. 이 코드의 고정된 값과 서버 주소뿐이다. mcpUrl이 없으면 MCP 없이 (연결 확인).
   * 브라우저 작업이면 playwright를 더한다 (셸은 그대로 꺼져 있다)
   */
  static toml(
    mcpUrl: string | null,
    browser: BrowserMcp | null = null,
    shell = false,
    runtime: CliRuntime = CliRuntime.NONE,
    tools: readonly ExternalMcp[] = [],
    devtools: DevtoolsMcp | null = null,
    /** 작업 폴더의 경로들 (믿지 않는 폴더로 적는다) */
    folders: readonly string[] = [],
  ): string {
    // 셸을 연 칸의 일: Codex의 sandbox는 끄고 칸이 벽이다 (Claude Code와 같은 조건. Docker 안에서 Codex sandbox가 도는지도 불확실).
    // 셸 명령은 Codex가 받은 환경(프록시 · 칸의 홈)을 그대로 쓴다
    const sandbox = shell
      ? ['sandbox_mode = "danger-full-access"']
      : [`sandbox_mode = "${runtime.readOnly ? 'read-only' : 'workspace-write'}"`];
    // 러너가 작업마다 만드는 설정이고 작업이 끝나면 지운다 (파일 안에는 주석을 쓰지 않는다: 러너 코드에 # 글을 두지 않는 규칙)
    // 모델 · 생각 강도는 표([...])보다 앞의 맨 위 칸이다. 비었으면 CLI의 기본 (2차 7단계)
    const tuning = [
      ...(runtime.model === '' ? [] : [`model = ${JSON.stringify(runtime.model)}`]),
      ...(CodexConfig.EFFORTS.includes(runtime.effort)
        ? [`model_reasoning_effort = ${JSON.stringify(runtime.effort)}`]
        : []),
    ];
    // 웹 검색은 CLI 내장 검색 (구독 안에서, 2026-12-05). 연결 확인(MCP 없음) · 로그인된 사이트 일(D5)은 끈다
    const search = mcpUrl !== null && !browser?.loggedIn && !runtime.readOnly;
    const lines = [
      'cli_auth_credentials_store = "file"',
      'approval_policy = "never"',
      ...tuning,
      ...sandbox,
      `web_search = "${search ? 'live' : 'disabled'}"`,
      ...(shell ? [] : ['', '[sandbox_workspace_write]', 'network_access = false']),
      '',
      '[shell_environment_policy]',
      `inherit = "${shell ? 'all' : 'core'}"`,
      '',
      '[features]',
      `shell_tool = ${shell}`,
      'unified_exec = false',
      'view_image = false',
    ];
    if (mcpUrl !== null)
      lines.push(
        '',
        `[mcp_servers.${CodexStream.SERVER}]`,
        `url = ${JSON.stringify(mcpUrl)}`,
        `bearer_token_env_var = "${CodexConfig.TOKEN_ENV}"`,
        // 로그인된 사이트 일은 바깥 주소를 여는 Moida 도구를 끈다 (D5). 내장 웹 검색은 늘 꺼져 있다
        ...(browser?.loggedIn
          ? [`disabled_tools = ${CodexConfig.list(BrowserMcp.CLOSED_MOIDA_TOOLS)}`]
          : []),
      );
    if (mcpUrl !== null && browser)
      lines.push(
        '',
        `[mcp_servers.${BrowserMcp.SERVER}]`,
        `command = ${JSON.stringify(browser.command)}`,
        `args = ${CodexConfig.list(browser.args)}`,
        CodexConfig.APPROVED,
      );
    if (mcpUrl !== null && devtools)
      lines.push(
        '',
        `[mcp_servers.${DevtoolsMcp.SERVER}]`,
        `command = ${JSON.stringify(devtools.command)}`,
        `args = ${CodexConfig.list(devtools.args)}`,
        CodexConfig.APPROVED,
        ...(devtools.blocked.length > 0
          ? [`disabled_tools = ${CodexConfig.list(devtools.blocked)}`]
          : []),
      );
    if (mcpUrl !== null)
      tools.forEach((tool, i) => {
        const headers = Object.keys(tool.headers).map(
          (name, j) => `${JSON.stringify(name)} = ${JSON.stringify(CodexConfig.toolEnv(i, j))}`,
        );
        if (tool.local) {
          // 로컬(npm) 커넥터: 환경 변수 값은 설정 파일에 남기지 않고 이름만 넘긴다 (env_vars, 값은 Codex의 환경으로)
          const { command, argv, env } = tool.local;
          lines.push('', `[mcp_servers.${tool.server}]`, `command = ${JSON.stringify(command)}`);
          lines.push(`args = ${CodexConfig.list(argv)}`, CodexConfig.APPROVED);
          if (Object.keys(env).length > 0)
            lines.push(`env_vars = ${CodexConfig.list(Object.keys(env))}`);
          if (tool.blocked.length > 0)
            lines.push(`disabled_tools = ${CodexConfig.list(tool.blocked)}`);
          return;
        }
        lines.push('', `[mcp_servers.${tool.server}]`, `url = ${JSON.stringify(tool.url)}`);
        lines.push(CodexConfig.APPROVED);
        if (headers.length > 0) lines.push(`env_http_headers = { ${headers.join(', ')} }`);
        // 지우는 도구는 끈다 (원칙 7, Codex의 서버마다 disabled_tools)
        if (tool.blocked.length > 0)
          lines.push(`disabled_tools = ${CodexConfig.list(tool.blocked)}`);
      });
    for (const folder of folders)
      lines.push('', `[projects.${JSON.stringify(folder)}]`, 'trust_level = "untrusted"');
    return `${lines.join('\n')}\n`;
  }

  /** TOML의 글자 목록 */
  static list(names: readonly string[]): string {
    return `[${names.map((t) => JSON.stringify(t)).join(', ')}]`;
  }

  /** 외부 도구 i의 머리글 j를 넘기는 환경 변수 이름 (설정 파일에는 이름만, 값은 환경으로) */
  private static toolEnv(i: number, j: number): string {
    return `MOIDA_TOOL_${i}_${j}`;
  }

  /** 외부 도구의 머리글 값들 (환경 변수 이름 → 값) */
  static toolValues(tools: readonly ExternalMcp[]): Record<string, string> {
    return Object.fromEntries(
      tools.flatMap((tool, i) => [
        ...Object.values(tool.headers).map((value, j) => [CodexConfig.toolEnv(i, j), value]),
        ...Object.entries(tool.local?.env ?? {}),
      ]),
    );
  }

  /** 작업 폴더를 Codex가 찾을 이름들: 그대로와 링크를 푼 것 (Windows는 소문자로도) */
  static async foldersOf(workDir: string): Promise<readonly string[]> {
    const real = await realpath(workDir).catch(() => workDir);
    const names = [workDir, real];
    const lower = process.platform === 'win32' ? names.map((name) => name.toLowerCase()) : [];
    return [...new Set([...names, ...lower])];
  }
}
