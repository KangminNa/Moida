import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AiProcess } from './ai-process';
import type { AiStream, AiTool } from './ai-tool';
import { BrowserMcp } from './browser-mcp';
import { CliCommand } from './cli-command';
import { CliRuntime } from './cli-runtime';
import { CodexSignin } from './codex-signin';
import { CodexStream } from './codex-stream';
import { DevtoolsMcp } from './devtools-mcp';
import type { EngineAdapter } from './engine-adapter';
import type { ExternalMcp } from './external-mcp';
import type { Job } from './job';
import { JobWorkspace } from './job-workspace';
import type { PromptPack } from './prompt-pack';
import type { RunnerConfig } from './runner-config';
import type { SandboxRoom } from './sandbox-room';

// Codex CLI를 부르는 법: 공식 `codex exec --json`을 ChatGPT 구독 로그인(auth.json)으로 그대로 띄운다.
//
// 격리: CODEX_HOME은 작업마다 새 설정 폴더(config/)라 사용자의 설정 · MCP · 규칙 · 기록을 물려받지 않는다.
// 권한: 셸을 끈다 (features.shell_tool · unified_exec). 남는 것은 작업 폴더 안 파일 고치기(apply_patch)와 moida MCP뿐이다.
//       sandbox는 workspace-write(작업 폴더만 쓰기, 네트워크 없음)로 둔다: 셸이 다시 열려도 두 번째 벽이 되게.
//       읽기는 sandbox가 막지 않아서(실험으로 확인) 셸을 끄는 것이 첫 벽이다.
//       --strict-config: 설정 이름이 바뀐 버전이면 셸이 조용히 열리지 않고 시작부터 실패한다.
// 스킬: 셸이 없어 SKILL.md를 스스로 읽지 못하므로 지시문에 넣는다.
// MCP: moida (브라우저 작업이면 playwright, 허락한 외부 도구 x-*). 작업 토큰 · 외부 도구의 머리글 값은 환경 변수로만 넘기고
//      (bearer_token_env_var · env_http_headers), 셸 명령에는 기본만 넘긴다(shell_environment_policy).
//      env_http_headers는 Codex 설정 문서의 이름이다. 버전이 바뀌어 모르는 이름이 되면 --strict-config가 시작부터 막는다 (토큰 없이 조용히 붙지 않는다).
// 자격: auth.json은 쓸 때 갱신 토큰이 바뀐다. 끝난 뒤 바뀌었으면 서버에 되돌려 쓴다 (changedCredential → ai_login_refresh).
// 설정 값은 Codex 0.164.0의 --strict-config로 이름을 확인했다.
export class CodexCli implements AiTool {
  static readonly TOOL = 'codex';
  private static readonly TOKEN_ENV = 'MOIDA_RUN_TOKEN';
  /** 사용자 환경에서 넘기는 것. 나머지(기기 토큰, 다른 API 키 포함)는 Codex에게 가지 않는다 */
  private static readonly PASSED_ENV = [
    'PATH',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TZ',
    'TMPDIR',
    'USER',
    // 코드 러너 칸은 나가는 프록시로만 바깥(모델 API)에 닿는다
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'https_proxy',
    'http_proxy',
    'no_proxy',
  ];
  /** auth.json의 크기 한도 (되돌려 쓸 때 읽는다) */
  private static readonly AUTH_MAX = 64 * 1024;
  /** auth.json 안에서 로그에서 지울 만큼 긴 값 (토큰) */
  private static readonly SECRET_MIN = 16;

  readonly id = CodexCli.TOOL;

  constructor(
    readonly bin: string,
    /** auth.json 원문 */
    private readonly authJson: string,
    private readonly mcpUrl: string,
    private readonly skillsDir: string,
    /** 서버 브라우저의 CDP 주소. 없으면 브라우저 작업에도 붙이지 않는다 */
    private readonly browserUrl: string | null = null,
    /** auth.json이 API 키 한 줄인가 (바뀌지 않아 되돌려 쓰지 않는다) */
    private readonly apiKey = false,
  ) {}

  /** API 키 로그인의 auth.json (codex login --with-api-key가 쓰는 모양) */
  static apiKeyAuth(key: string): string {
    return `${JSON.stringify({ OPENAI_API_KEY: key })}\n`;
  }

  /** 이 일에 붙인 브라우저 (어댑터는 일마다 새로 만든다) */
  private browser: BrowserMcp | null = null;
  /** 칸의 테스트 브라우저 (Moida 2 S3, 켠 칸에서만) */
  private devtools: DevtoolsMcp | null = null;
  /** 셸을 여는가: 코드 러너 칸의 자리에서 하는 일(코드)만 */
  private shell = false;
  /** 새것이 와서 시작한 회차 (8p장): 쓰는 곳 없이 */
  private readOnly = false;
  /** 이 일에 붙인 외부 도구 (2차 7단계). MCP가 붙는 일이고 셸이 없을 때만 */
  private tools: readonly ExternalMcp[] = [];
  /** model_reasoning_effort가 받는 값. 모르는 값은 쓰지 않고 CLI의 기본으로 (서버 AgentRuntime과 같다) */
  static readonly EFFORTS: readonly string[] = ['low', 'medium', 'high'];

  /**
   * CODEX_HOME/config.toml. 이 코드의 고정된 값과 서버 주소뿐이다. mcpUrl이 없으면 MCP 없이 (연결 확인).
   * 브라우저 작업이면 playwright를 더한다 (셸은 그대로 꺼져 있다)
   */
  static configToml(
    mcpUrl: string | null,
    browser: BrowserMcp | null = null,
    shell = false,
    runtime: CliRuntime = CliRuntime.NONE,
    tools: readonly ExternalMcp[] = [],
    devtools: DevtoolsMcp | null = null,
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
      ...(CodexCli.EFFORTS.includes(runtime.effort)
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
        `bearer_token_env_var = "${CodexCli.TOKEN_ENV}"`,
        // 로그인된 사이트 일은 바깥 주소를 여는 Moida 도구를 끈다 (D5). 내장 웹 검색은 늘 꺼져 있다
        ...(browser?.loggedIn
          ? [`disabled_tools = ${CodexCli.list(BrowserMcp.CLOSED_MOIDA_TOOLS)}`]
          : []),
      );
    if (mcpUrl !== null && browser)
      lines.push(
        '',
        `[mcp_servers.${BrowserMcp.SERVER}]`,
        `command = ${JSON.stringify(browser.command)}`,
        `args = [${browser.args.map((a) => JSON.stringify(a)).join(', ')}]`,
      );
    if (mcpUrl !== null && devtools)
      lines.push(
        '',
        `[mcp_servers.${DevtoolsMcp.SERVER}]`,
        `command = ${JSON.stringify(devtools.command)}`,
        `args = [${devtools.args.map((a) => JSON.stringify(a)).join(', ')}]`,
        ...(devtools.blocked.length > 0
          ? [`disabled_tools = ${CodexCli.list(devtools.blocked)}`]
          : []),
      );
    if (mcpUrl !== null)
      tools.forEach((tool, i) => {
        const headers = Object.keys(tool.headers).map(
          (name, j) => `${JSON.stringify(name)} = ${JSON.stringify(CodexCli.toolEnv(i, j))}`,
        );
        if (tool.local) {
          // 로컬(npm) 커넥터: 환경 변수 값은 설정 파일에 남기지 않고 이름만 넘긴다 (env_vars, 값은 Codex의 환경으로)
          const { command, argv, env } = tool.local;
          lines.push('', `[mcp_servers.${tool.server}]`, `command = ${JSON.stringify(command)}`);
          lines.push(`args = ${CodexCli.list(argv)}`);
          if (Object.keys(env).length > 0)
            lines.push(`env_vars = ${CodexCli.list(Object.keys(env))}`);
          if (tool.blocked.length > 0)
            lines.push(`disabled_tools = ${CodexCli.list(tool.blocked)}`);
          return;
        }
        lines.push('', `[mcp_servers.${tool.server}]`, `url = ${JSON.stringify(tool.url)}`);
        if (headers.length > 0) lines.push(`env_http_headers = { ${headers.join(', ')} }`);
        // 지우는 도구는 끈다 (원칙 7, Codex의 서버마다 disabled_tools)
        if (tool.blocked.length > 0) lines.push(`disabled_tools = ${CodexCli.list(tool.blocked)}`);
      });
    return `${lines.join('\n')}\n`;
  }

  /** TOML의 글자 목록 */
  private static list(names: readonly string[]): string {
    return `[${names.map((t) => JSON.stringify(t)).join(', ')}]`;
  }

  /** 외부 도구 i의 머리글 j를 넘기는 환경 변수 이름 (설정 파일에는 이름만, 값은 환경으로) */
  private static toolEnv(i: number, j: number): string {
    return `MOIDA_TOOL_${i}_${j}`;
  }

  /** 외부 도구의 머리글 값들 (환경 변수 이름 → 값) */
  private static toolValues(tools: readonly ExternalMcp[]): Record<string, string> {
    return Object.fromEntries(
      tools.flatMap((tool, i) => [
        ...Object.values(tool.headers).map((value, j) => [CodexCli.toolEnv(i, j), value]),
        ...Object.entries(tool.local?.env ?? {}),
      ]),
    );
  }

  async open(job: Job, room: SandboxRoom | null = null): Promise<JobWorkspace> {
    // 세션은 늘 새로 (--ephemeral, 재개하지 않는다)
    const workspace = await JobWorkspace.open(null, null, null, this.skillsDir, room);
    const mcp = job.runToken === null ? null : this.mcpUrl;
    this.browser = mcp === null ? null : BrowserMcp.for(job, this.browserUrl);
    this.devtools = mcp === null ? null : DevtoolsMcp.for(job);
    this.readOnly = job.runtime.readOnly;
    this.shell = !this.readOnly && job.sandboxed && room !== null && mcp !== null;
    // 로그인된 사이트 일은 바깥 MCP 도구를 붙이지 않는다 (D5)
    this.tools = mcp === null || job.sandboxed || this.browser?.loggedIn ? [] : job.runtime.tools;
    await writeFile(
      join(workspace.configDir, 'config.toml'),
      CodexCli.configToml(mcp, this.browser, this.shell, job.runtime, this.tools, this.devtools),
      {
        mode: 0o600,
      },
    );
    await writeFile(join(workspace.configDir, 'auth.json'), this.authJson, { mode: 0o600 });
    return workspace;
  }

  /** photos: 지시에 붙일 사진 (작업 폴더 안의 경로, 대화에 사진 넣기 ②-b) */
  args(workspace: JobWorkspace, photos: readonly string[] = []): readonly string[] {
    return [
      'exec',
      // 값을 여럿 받는 옵션이라 사진마다 하나씩, 다음 옵션 앞에 둔다 (지시문의 - 를 사진으로 읽지 않게)
      ...photos.flatMap((file) => ['--image', file]),
      '--json',
      '--strict-config',
      '--skip-git-repo-check',
      '--ephemeral',
      '--sandbox',
      this.shell ? 'danger-full-access' : this.readOnly ? 'read-only' : 'workspace-write',
      '--cd',
      workspace.workDir,
      // 사람 폴더(L1)에서 돌면 결과물 폴더는 그 밖이라 쓰기를 열어 준다
      ...(workspace.inFolder && !this.readOnly ? ['--add-dir', workspace.outputsDir] : []),
      '-',
    ];
  }

  env(
    job: Job,
    workspace: JobWorkspace,
    parent: Readonly<Record<string, string | undefined>>,
  ): Readonly<Record<string, string>> {
    const passed = CodexCli.PASSED_ENV.flatMap((name) => {
      const value = parent[name];
      return value === undefined ? [] : [[name, value] as const];
    });
    return {
      ...CliCommand.systemEnv(parent),
      ...Object.fromEntries(passed),
      HOME: workspace.homeDir,
      ...(workspace.tmpDir === null ? {} : { TMPDIR: workspace.tmpDir }),
      CODEX_HOME: workspace.configDir,
      ...(job.runToken === null ? {} : { [CodexCli.TOKEN_ENV]: job.runToken }),
      ...CodexCli.toolValues(this.tools),
    };
  }

  start(
    job: Job,
    workspace: JobWorkspace,
    prompts: PromptPack,
    onLine: (line: string) => void,
  ): AiProcess {
    // 서버가 실어 보낸 판이 먼저, 옛 서버면 디스크의 skills/
    const skill =
      job.skillPackage?.skillMd ??
      (job.skill === null ? null : JobWorkspace.skillText(job.skill, this.skillsDir));
    return new AiProcess(
      this.bin,
      this.args(workspace, job.refs.attachedPhotos),
      workspace.workDir,
      this.env(job, workspace, process.env),
      job.prompt(prompts, false, skill, workspace.outputsDir),
      onLine,
      workspace.user,
    );
  }

  stream(): AiStream {
    return new CodexStream(
      [
        CodexStream.SERVER,
        ...(this.browser ? [BrowserMcp.SERVER] : []),
        ...(this.devtools ? [DevtoolsMcp.SERVER] : []),
        ...this.tools.map((t) => t.server),
      ],
      this.shell,
    );
  }

  async changedCredential(workspace: JobWorkspace): Promise<string | null> {
    if (this.apiKey) return null;
    const now = await workspace.readConfig('auth.json', CodexCli.AUTH_MAX);
    return now !== null && now.trim() !== '' && now !== this.authJson ? now : null;
  }

  /** auth.json 안의 토큰들 (access · refresh · id). 모양이 바뀌어도 긴 문자열은 모두 지운다 */
  get secrets(): readonly string[] {
    const found: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string' && value.length >= CodexCli.SECRET_MIN) found.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk);
    };
    try {
      walk(JSON.parse(this.authJson));
    } catch {
      found.push(this.authJson);
    }
    return found;
  }
}

/** 엔진 codex (engines.json). 실행은 CodexCli, 웹 로그인은 CodexSignin. 로그인은 서버나 이 컴퓨터의 파일에서 받는다 (auth.json은 쓸 때 바뀐다) */
export class CodexEngine implements EngineAdapter {
  readonly name = CodexCli.TOOL;
  readonly efforts = CodexCli.EFFORTS;
  readonly bin = { env: 'MOIDA_RUNNER_CODEX_CLI', fallback: 'codex' };
  readonly ownLogin = null;
  readonly ownFile = 'MOIDA_CODEX_AUTH_FILE';
  readonly ownMethod = 'subscription';
  readonly resumes = false;
  /** 받은 사진을 codex exec --image로 지시에 붙인다 (셸이 없어 파일을 그림으로 읽는 길이 없다) */
  readonly photos = 'attach';
  readonly signin = new CodexSignin();

  /**
   * method api_key (2026-12-01): 자격은 OpenAI API 키 한 줄이다. Codex CLI가 `codex login --with-api-key`로 쓰는
   * auth.json의 모양 그대로({"OPENAI_API_KEY": 키}) 일의 CODEX_HOME에 두고 띄운다 (로그인 명령은 돌리지 않는다).
   * 키는 실행해도 바뀌지 않아 되돌려 쓰지 않는다
   */
  tool(credential: string, config: RunnerConfig, method = 'subscription'): AiTool {
    const apiKey = method === 'api_key';
    return new CodexCli(
      config.binOf(this),
      apiKey ? CodexCli.apiKeyAuth(credential) : credential,
      config.mcpUrl,
      config.skillsDir,
      config.browserUrl,
      apiKey,
    );
  }
}
