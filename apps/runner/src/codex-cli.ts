import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AiMask } from './ai-mask';
import { type AiChild, AiProcess } from './ai-process';
import type { AiStream, AiTool } from './ai-tool';
import { BrowserMcp } from './browser-mcp';
import { CliCommand } from './cli-command';
import { CODEX_SESSIONS } from './cli-sessions';
import { CodexConfig } from './codex-config';
import { CodexSignin } from './codex-signin';
import { CodexStream } from './codex-stream';
import { CodexTalk } from './codex-talk';
import { DevtoolsMcp } from './devtools-mcp';
import type { EngineAdapter } from './engine-adapter';
import type { ExternalMcp } from './external-mcp';
import type { Job } from './job';
import { JobWorkspace } from './job-workspace';
import type { LineagePlace } from './lineage-store';
import type { PromptPack } from './prompt-pack';
import type { RunnerConfig } from './runner-config';
import type { SandboxRoom } from './sandbox-room';

// Codex CLI를 부르는 법: 공식 `codex exec --json`을 ChatGPT 구독 로그인(auth.json)으로 그대로 띄운다.
// 대화의 회차(도중에 온 말을 듣는 실행)와 세션을 남기는 일은 같은 설정으로 공식 `codex app-server`를 띄운다 (CodexTalk, 2026-12-30).
// 세션: 남기는 일(run.keep)은 세션 키의 고정 자리에서 돌고 다음 실행이 그 세션을 이어받는다. codex exec는 늘 새로 (--ephemeral):
//       exec resume은 폴더 제한을 받지 않고 토큰을 앞 실행까지 더해 알린다.
//
// 격리: CODEX_HOME은 작업마다 새 설정 폴더(config/)라 사용자의 설정 · MCP · 규칙 · 기록을 물려받지 않는다.
// 권한: 셸을 끈다 (features.shell_tool · unified_exec). 남는 것은 작업 폴더 안 파일 고치기(apply_patch)와 moida MCP뿐이다.
//       sandbox는 workspace-write(작업 폴더만 쓰기, 네트워크 없음)로 둔다: 셸이 다시 열려도 두 번째 벽이 되게.
//       읽기는 sandbox가 막지 않아서(실험으로 확인) 셸을 끄는 것이 첫 벽이다.
//       작업 폴더는 믿지 않는 폴더로 적는다: 폴더 안의 .codex 설정 · 훅을 읽지 않게 (2026-12-30).
//       --strict-config: 설정 이름이 바뀐 버전이면 셸이 조용히 열리지 않고 시작부터 실패한다.
// 스킬: 셸이 없어 SKILL.md를 스스로 읽지 못하므로 지시문에 넣는다. 이어받은 세션이 같은 글을 기억하면 다시 넣지 않는다.
// MCP: moida (브라우저 작업이면 playwright, 허락한 외부 도구 x-*). 작업 토큰 · 외부 도구의 머리글 값은 환경 변수로만 넘기고
//      (bearer_token_env_var · env_http_headers), 셸 명령에는 기본만 넘긴다(shell_environment_policy).
//      Moida가 아닌 서버에는 default_tools_approval_mode = "approve": 붙일지와 끌 도구는 이미 관리자와 서버가 정했고,
//      적지 않으면 approval_policy never에서 Codex가 읽기 표시 없는 도구를 모두 거절한다 (2026-12-30에 잼).
//      env_http_headers는 Codex 설정 문서의 이름이다. 버전이 바뀌어 모르는 이름이 되면 --strict-config가 시작부터 막는다 (토큰 없이 조용히 붙지 않는다).
// 자격: auth.json은 쓸 때 갱신 토큰이 바뀐다. 끝난 뒤 바뀌었으면 서버에 되돌려 쓴다 (changedCredential → ai_login_refresh).
// 설정 값은 Codex 0.164.0의 --strict-config로 이름을 확인했다.
export class CodexCli implements AiTool {
  static readonly TOOL = 'codex';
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
  /** 도중에 온 말을 듣는 실행인가 (JobLineage.hears) */
  private hears = false;
  /** 세션 파일을 남기는가 (세션 키의 고정 자리에서 돈다) */
  private keep = false;
  /** 이어받을 앞 세션. 새로 시작하면 null */
  private resumeFrom: string | null = null;
  /** 그 세션이 이번 스킬 글을 기억하는가 */
  private knowsSkill = false;
  /** 새것이 와서 시작한 회차 (8p장): 쓰는 곳 없이 */
  private readOnly = false;
  /** 이 일에 붙인 외부 도구 (2차 7단계). MCP가 붙는 일이고 셸이 없을 때만 */
  private tools: readonly ExternalMcp[] = [];

  async open(
    job: Job,
    room: SandboxRoom | null = null,
    place: LineagePlace | null = null,
  ): Promise<JobWorkspace> {
    const { skillsDir } = this;
    const workspace = await JobWorkspace.open(null, null, null, skillsDir, room, null, place);
    this.keep = place !== null;
    this.resumeFrom = place === null ? null : (job.lineage?.resumeFrom ?? null);
    const skill = AiMask.hide(this.skillOf(job)?.trim() ?? '');
    this.knowsSkill =
      this.resumeFrom !== null && ((await place?.remembers(this.resumeFrom, skill)) ?? false);
    const mcp = job.runToken === null ? null : this.mcpUrl;
    this.browser = mcp === null ? null : BrowserMcp.for(job, this.browserUrl);
    this.devtools = mcp === null ? null : DevtoolsMcp.for(job);
    this.readOnly = job.runtime.readOnly;
    this.hears = job.lineage?.hears ?? false;
    this.shell = !this.readOnly && job.sandboxed && room !== null && mcp !== null;
    // 로그인된 사이트 일은 바깥 MCP 도구를 붙이지 않는다 (D5)
    this.tools = mcp === null || job.sandboxed || this.browser?.loggedIn ? [] : job.runtime.tools;
    await writeFile(
      join(workspace.configDir, 'config.toml'),
      CodexConfig.toml(
        mcp,
        this.browser,
        this.shell,
        job.runtime,
        this.tools,
        this.devtools,
        // 사람 폴더는 자리를 만든 뒤에 정해진다 (JobWorkspace.workIn): 일이 도는 폴더를 적는다
        await CodexConfig.foldersOf(job.workDir ?? workspace.workDir),
      ),
      { mode: 0o600 },
    );
    await writeFile(join(workspace.configDir, 'auth.json'), this.authJson, { mode: 0o600 });
    return workspace;
  }

  /** 도중에 말을 받는 방식의 인자. sandbox · 승인은 config.toml에서 읽는다 */
  talkArgs(workspace: JobWorkspace): readonly string[] {
    const roots = `sandbox_workspace_write.writable_roots=${CodexConfig.list([workspace.outputsDir])}`;
    return [
      'app-server',
      '--strict-config',
      ...(workspace.inFolder && !this.readOnly ? ['-c', roots] : []),
    ];
  }

  private get sandbox(): string {
    if (this.shell) return 'danger-full-access';
    return this.readOnly ? 'read-only' : 'workspace-write';
  }

  /** 서버가 실어 보낸 판이 먼저, 옛 서버면 디스크의 skills/ */
  private skillOf(job: Job): string | null {
    const shipped = job.skillPackage?.skillMd ?? null;
    if (shipped !== null || job.skill === null) return shipped;
    return JobWorkspace.skillText(job.skill, this.skillsDir);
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
      this.sandbox,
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
      ...(job.runToken === null ? {} : { [CodexConfig.TOKEN_ENV]: job.runToken }),
      ...CodexConfig.toolValues(this.tools),
    };
  }

  start(
    job: Job,
    workspace: JobWorkspace,
    prompts: PromptPack,
    onLine: (line: string) => void,
  ): AiChild {
    const skill = this.skillOf(job);
    const { outputsDir } = workspace;
    // 이어받지 못하면 앞 대화를 글로 실은 지시로 새로 시작한다
    const fresh = job.withLineage(job.lineage?.started(null) ?? null);
    const prompt = fresh.prompt(prompts, false, skill, outputsDir);
    const photos = job.refs.attachedPhotos;
    const env = this.env(job, workspace, process.env);
    const { workDir: cwd, user } = workspace;
    const run = (args: readonly string[], said: string | null, hear: (line: string) => void) =>
      new AiProcess(this.bin, args, cwd, env, said, hear, user);
    const exec = () => run(this.args(workspace, photos), prompt, onLine);
    if (!this.hears && !this.keep) return exec();
    const { sandbox } = this;
    const fork = job.lineage?.forkPath ? job.lineage.source : null;
    const thread = fork ?? this.resumeFrom;
    const { model } = job.runtime;
    const effort = CodexConfig.EFFORTS.includes(job.runtime.effort) ? job.runtime.effort : '';
    const known = this.knowsSkill ? prompts.fill('skill-known') : skill;
    const again = job.prompt(prompts, false, known, outputsDir);
    const opening = {
      prompt,
      resume:
        thread === null
          ? null
          : { thread, fork: fork !== null, prompt: again, model, effort, sandbox },
      keep: this.keep,
      photos: photos.map((file) => resolve(cwd, file)),
      cwd,
      talk: (hear: (line: string) => void) => run(this.talkArgs(workspace), null, hear),
      exec,
    };
    return new CodexTalk(opening, onLine);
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
  readonly efforts = CodexConfig.EFFORTS;
  readonly bin = { env: 'MOIDA_RUNNER_CODEX_CLI', fallback: 'codex' };
  readonly ownLogin = null;
  readonly ownFile = 'MOIDA_CODEX_AUTH_FILE';
  readonly ownMethod = 'subscription';
  readonly sessions = CODEX_SESSIONS;
  /** 재 본 가장 옛 버전 (서버 이미지의 버전) */
  readonly hearsFrom = [0, 164, 0];
  /** 재 본 가장 옛 버전 (thread/fork) */
  readonly forksFrom = [0, 164, 0];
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
