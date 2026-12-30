import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AiProcess } from './ai-process';
import type { AiStream, AiTool } from './ai-tool';
import { BrowserMcp } from './browser-mcp';
import { CliCommand } from './cli-command';
import type { EngineAdapter } from './engine-adapter';
import type { ExternalMcp } from './external-mcp';
import { GeminiStream } from './gemini-stream';
import type { Job } from './job';
import { JobWorkspace } from './job-workspace';
import type { PromptPack } from './prompt-pack';
import type { RunnerConfig } from './runner-config';
import type { SandboxRoom } from './sandbox-room';
import { TokenOnlySignin } from './token-only-signin';

// Gemini CLI를 부르는 법 (2026-11-28): 공식 `gemini -p … --output-format stream-json`을 Gemini API 키로 띄운다.
// 확인한 것은 @google/gemini-cli 0.71.1의 묶음 코드다 (실제 계정 · 실제 AI로는 돌려 보지 않았다):
//   - 지시는 표준 입력으로 넘긴다. -p의 글은 표준 입력 뒤에 붙고, -p가 있으면 대화 없이 한 번 돈다
//   - 로그인은 환경 변수 GEMINI_API_KEY가 있으면 그것 (대화 없는 실행의 인증 확인 getAuthTypeFromEnv).
//     개인 Google 계정 · Google AI Pro/Ultra 구독은 2026-06-18에 Antigravity CLI로 옮겨 Gemini CLI로는 쓰지 못한다 (패키지 README)
//   - 설정 폴더는 GEMINI_CLI_HOME/.gemini (작업마다 새로, 사용자의 설정 · 기록을 물려받지 않는다).
//     settings.json의 $이름은 환경 변수로 바뀐다 (작업 토큰 · 커넥터 머리글은 파일에 이름만 쓰고 값은 환경으로)
//   - MCP: settings.json의 mcpServers(httpUrl · headers), --allowed-mcp-server-names로 그 이름만
//   - 도구: --approval-mode yolo(묻지 않고 실행. 대화 없는 실행이라 물을 사람이 없다), tools.exclude로 셸 · web_fetch를 끈다.
//     칸의 일(코드)만 셸을 연다 (칸이 벽, Codex와 같은 조건)
//   - 켜진 폴더의 .gemini/settings.json과 .env를 읽는다 (0.71.1 · 0.74.1에서 확인). 받아 온 저장소가 정한 것이라
//     사람 폴더의 일은 러너의 빈 폴더에서 켜고, 그 폴더는 --include-directories로 열어 규칙 글(GEMINI.md)만 읽는다
// 스킬은 지시문에 넣는다 (Codex와 같다). 사진은 아직 넘기지 않는다 (photos null: 지시문에 받지 못한 사진으로 적힌다).
export class GeminiCli implements AiTool {
  static readonly TOOL = 'gemini';
  private static readonly TOKEN_ENV = 'MOIDA_RUN_TOKEN';
  /** 표준 입력의 지시 뒤에 붙는 -p 글 */
  private static readonly NUDGE = '위 지시대로 일을 끝내고 답한다.';
  /** 사용자 환경에서 넘기는 것. 나머지(기기 토큰, 다른 API 키 포함)는 Gemini에게 가지 않는다 */
  private static readonly PASSED_ENV = [
    'PATH',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TZ',
    'TMPDIR',
    'USER',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'https_proxy',
    'http_proxy',
    'no_proxy',
  ];

  readonly id = GeminiCli.TOOL;
  private browser: BrowserMcp | null = null;
  private shell = false;
  private tools: readonly ExternalMcp[] = [];
  private servers: readonly string[] = [];

  constructor(
    readonly bin: string,
    /** Gemini API 키 */
    private readonly apiKey: string,
    private readonly mcpUrl: string,
    private readonly skillsDir: string,
    private readonly browserUrl: string | null = null,
  ) {}

  /** GEMINI_CLI_HOME/.gemini/settings.json. 이 코드의 고정된 값과 서버 주소 · 환경 변수 이름뿐이다 */
  static settings(
    mcpUrl: string | null,
    browser: BrowserMcp | null = null,
    shell = false,
    tools: readonly ExternalMcp[] = [],
    readOnly = false,
  ): Record<string, unknown> {
    const servers: Record<string, unknown> = {};
    if (mcpUrl !== null) {
      servers[GeminiStream.SERVER] = {
        httpUrl: mcpUrl,
        headers: { Authorization: `Bearer $${GeminiCli.TOKEN_ENV}` },
        trust: true,
        // 로그인된 사이트 일은 바깥 주소를 여는 Moida 도구를 끈다 (D5)
        ...(browser?.loggedIn ? { excludeTools: [...BrowserMcp.CLOSED_MOIDA_TOOLS] } : {}),
      };
      if (browser)
        servers[BrowserMcp.SERVER] = {
          command: browser.command,
          args: [...browser.args],
          trust: true,
        };
      tools.forEach((tool, i) => {
        const headers = Object.fromEntries(
          Object.keys(tool.headers).map((name, j) => [name, `$${GeminiCli.toolEnv(i, j)}`]),
        );
        // 지우는 도구는 끈다 (원칙 7, 서버마다 excludeTools)
        const off = tool.blocked.length > 0 ? { excludeTools: [...tool.blocked] } : {};
        servers[tool.server] = tool.local
          ? {
              command: tool.local.command,
              args: tool.local.argv,
              env: { ...tool.local.env },
              trust: true,
              ...off,
            }
          : { httpUrl: tool.url, headers, trust: true, ...off };
      });
    }
    // 로그인된 사이트 일은 내장 검색도 끈다 (D5). 그 밖에는 내장 검색이 웹 검색의 길 하나 (2026-12-05)
    const off = [
      ...(shell ? [] : [GeminiStream.SHELL]),
      ...GeminiStream.OFF,
      ...(browser?.loggedIn || readOnly ? [GeminiStream.SEARCH] : []),
      ...(readOnly ? GeminiStream.WRITE_TOOLS : []),
    ];
    // 새것이 와서 시작한 회차 (8p장): 내장 도구는 읽는 것만 (core는 허락 목록), 쓰는 것은 이름으로도 뺀다
    const core = readOnly
      ? { core: [...GeminiStream.READ_TOOLS].filter((t) => !off.includes(t)) }
      : {};
    return {
      mcpServers: servers,
      tools: { exclude: off, ...core },
      context: { loadMemoryFromIncludeDirectories: true },
    };
  }

  private static toolEnv(i: number, j: number): string {
    return `MOIDA_TOOL_${i}_${j}`;
  }

  private static toolValues(tools: readonly ExternalMcp[]): Record<string, string> {
    return Object.fromEntries(
      tools.flatMap((tool, i) =>
        Object.values(tool.headers).map((value, j) => [GeminiCli.toolEnv(i, j), value]),
      ),
    );
  }

  async open(job: Job, room: SandboxRoom | null = null): Promise<JobWorkspace> {
    const workspace = await JobWorkspace.open(null, null, null, this.skillsDir, room);
    const mcp = job.runToken === null ? null : this.mcpUrl;
    this.browser = mcp === null ? null : BrowserMcp.for(job, this.browserUrl);
    const { readOnly } = job.runtime;
    this.shell = !readOnly && job.sandboxed && room !== null && mcp !== null;
    // 로그인된 사이트 일은 바깥 MCP 도구를 붙이지 않는다 (D5)
    this.tools = mcp === null || job.sandboxed || this.browser?.loggedIn ? [] : job.runtime.tools;
    this.servers =
      mcp === null
        ? []
        : [
            GeminiStream.SERVER,
            ...(this.browser ? [BrowserMcp.SERVER] : []),
            ...this.tools.map((t) => t.server),
          ];
    const dir = join(workspace.configDir, '.gemini');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const settings = GeminiCli.settings(mcp, this.browser, this.shell, this.tools, readOnly);
    await writeFile(join(dir, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`, {
      mode: 0o600,
    });
    return workspace;
  }

  args(job: Job, folder: string | null = null): readonly string[] {
    return [
      '--prompt',
      GeminiCli.NUDGE,
      '--output-format',
      'stream-json',
      '--approval-mode',
      'yolo',
      '--skip-trust',
      ...(folder === null ? [] : ['--include-directories', folder]),
      ...(this.servers.length > 0 ? ['--allowed-mcp-server-names', this.servers.join(',')] : []),
      ...(job.runtime.model === '' ? [] : ['--model', job.runtime.model]),
    ];
  }

  env(
    job: Job,
    workspace: JobWorkspace,
    parent: Readonly<Record<string, string | undefined>>,
  ): Readonly<Record<string, string>> {
    const passed = GeminiCli.PASSED_ENV.flatMap((name) => {
      const value = parent[name];
      return value === undefined ? [] : [[name, value] as const];
    });
    return {
      ...CliCommand.systemEnv(parent),
      ...Object.fromEntries(passed),
      HOME: workspace.homeDir,
      ...(workspace.tmpDir === null ? {} : { TMPDIR: workspace.tmpDir }),
      GEMINI_CLI_HOME: workspace.configDir,
      GEMINI_API_KEY: this.apiKey,
      ...(job.runToken === null ? {} : { [GeminiCli.TOKEN_ENV]: job.runToken }),
      ...GeminiCli.toolValues(this.tools),
    };
  }

  start(
    job: Job,
    workspace: JobWorkspace,
    prompts: PromptPack,
    onLine: (line: string) => void,
  ): AiProcess {
    const skill =
      job.skillPackage?.skillMd ??
      (job.skill === null ? null : JobWorkspace.skillText(job.skill, this.skillsDir));
    const folder = workspace.inFolder ? workspace.workDir : null;
    const said = job.prompt(prompts, false, skill, workspace.outputsDir);
    return new AiProcess(
      this.bin,
      this.args(job, folder),
      folder === null ? workspace.workDir : workspace.ownDir,
      this.env(job, workspace, process.env),
      folder === null ? said : `${prompts.fill('open-folder', { folder })}\n\n${said}`,
      onLine,
      workspace.user,
    );
  }

  stream(): AiStream {
    return new GeminiStream(
      this.servers.length > 0 ? this.servers : [GeminiStream.SERVER],
      this.shell,
    );
  }

  /** API 키는 바뀌지 않는다 */
  async changedCredential(): Promise<string | null> {
    return null;
  }

  get secrets(): readonly string[] {
    return [this.apiKey];
  }
}

/** 엔진 gemini (engines.json). 로그인은 API 키 하나: 러너의 GEMINI_API_KEY나 콘솔에 넣은 키. 웹 로그인은 없다 */
export class GeminiEngine implements EngineAdapter {
  readonly name = GeminiCli.TOOL;
  /** 생각 강도를 고르는 옵션은 확인하지 못해 넘기지 않는다 (engines.json도 비어 있다) */
  readonly efforts: readonly string[] = [];
  readonly bin = { env: 'MOIDA_RUNNER_GEMINI_CLI', fallback: 'gemini' };
  readonly ownLogin = 'GEMINI_API_KEY';
  readonly ownFile = null;
  readonly ownMethod = 'api_key';
  readonly sessions = null;
  readonly photos = null;
  readonly signin = new TokenOnlySignin();

  tool(credential: string, config: RunnerConfig): AiTool {
    return new GeminiCli(
      config.binOf(this),
      credential,
      config.mcpUrl,
      config.skillsDir,
      config.browserUrl,
    );
  }
}
