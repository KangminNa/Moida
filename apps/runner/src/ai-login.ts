import type { AiTool } from './ai-tool';
import { type EngineAdapter, EngineAdapters } from './engine-adapter';
import type { Job } from './job';
import { ServerUnreachable, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { OwnLoginFile } from './own-login-file';
import type { RunnerConfig } from './runner-config';

/** 일 하나에 쓸 AI 토큰. 메모리에만 있고 AI CLI에게는 환경 변수로만 넘긴다 */
export class AiLogin {
  /** 로그인 방식 (2026-12-01): 구독 로그인 · API 키. CLI에 넘기는 길과 비용 보기가 다르다 */
  static readonly SUBSCRIPTION = 'subscription';
  static readonly API_KEY = 'api_key';

  private constructor(
    readonly token: string | null,
    /** 토큰이 없는 이유. 일을 돌려줄 때 적는다 */
    readonly problem: string,
    /** 서버 로그인의 판. 바뀐 자격을 되돌려 쓸 때 보낸다. 환경 변수의 토큰이면 null */
    readonly version: number | null = null,
    readonly method: string = AiLogin.SUBSCRIPTION,
    /** 이 컴퓨터의 로그인 파일에서 읽었으면 그 파일: 바뀐 자격을 거기 되돌려 쓴다 */
    readonly file: OwnLoginFile | null = null,
  ) {}

  static of(token: string, version: number | null = null, method = AiLogin.SUBSCRIPTION): AiLogin {
    return new AiLogin(token, '', version, method);
  }

  /** 이 컴퓨터의 로그인 파일 (쓸 때마다 바뀌는 것) */
  static kept(file: OwnLoginFile, method: string): AiLogin {
    const token = file.read();
    return token === null
      ? AiLogin.missing('이 컴퓨터의 로그인을 찾지 못했어요. Moida 앱에서 다시 로그인해 주세요')
      : new AiLogin(token, '', null, method, file);
  }

  get usesApiKey(): boolean {
    return this.method === AiLogin.API_KEY;
  }

  /** 이 자격으로 만든 실행 어댑터. 토큰이 없거나 모르는 엔진이면 null */
  toolFor(engine: EngineAdapter | null, config: RunnerConfig): AiTool | null {
    return engine && this.token !== null ? engine.tool(this.token, config, this.method) : null;
  }

  static missing(problem: string): AiLogin {
    return new AiLogin(null, problem);
  }
}

// 일마다 쓸 토큰을 고른다. 환경 변수가 있으면 그것 (주인의 컴퓨터), 없으면 콘솔에 넣은 토큰을 서버에서 받는다 (서버 러너).
// 연결 확인은 콘솔에 넣은 토큰이 도는지 보는 일이라 환경 변수가 있어도 늘 서버에서 받는다.
// 쓸 로그인이 있는지는 일을 빌릴 때 서버가 본다 (next_jobs의 tools · own_logins). 그사이 만료되면 여기서 알고 돌려준다.
export class AiLogins {
  private static readonly EMPTY = '서버의 답에 AI 토큰이 없어요';

  constructor(
    private readonly server: Pick<MoidaServer, 'aiLogin'>,
    /** 러너가 스스로 가진 로그인 (엔진 이름 → 토큰, RunnerConfig.ownLogins) */
    private readonly own: Readonly<Record<string, string>>,
    /** 그 로그인의 방식 (엔진 어댑터의 ownMethod, 2026-12-01) */
    private readonly ownMethodOf: (tool: string) => string = () => AiLogin.SUBSCRIPTION,
    /** 파일에 둔 로그인 (RunnerConfig.ownFiles) */
    private readonly files: Readonly<Record<string, OwnLoginFile>> = {},
  ) {}

  static of(
    server: Pick<MoidaServer, 'aiLogin'>,
    config: Pick<RunnerConfig, 'ownLogins' | 'ownFiles'>,
  ): AiLogins {
    return new AiLogins(server, config.ownLogins, EngineAdapters.ownMethodOf, config.ownFiles);
  }

  /** 받지 못하면 왜 못 받았는지 담아 돌려준다. 기기 토큰이 틀린 것처럼 사람이 고쳐야 하는 오류만 던진다 */
  async forJob(job: Job): Promise<AiLogin> {
    // 환경 변수의 토큰은 그 엔진의 것이다 (Claude의 CLAUDE_CODE_OAUTH_TOKEN). 다른 엔진의 일에는 서버의 로그인을 받는다
    if (Object.hasOwn(this.own, job.tool) && !job.isAiTest)
      return AiLogin.of(this.own[job.tool] as string, null, this.ownMethodOf(job.tool));
    const file = Object.hasOwn(this.files, job.tool) ? this.files[job.tool] : undefined;
    if (file && !job.isAiTest) return AiLogin.kept(file, this.ownMethodOf(job.tool));
    try {
      const { token, version, method } = await this.server.aiLogin(job.tool);
      return token ? AiLogin.of(token, version, method) : AiLogin.missing(AiLogins.EMPTY);
    } catch (error) {
      if (!AiLogins.passing(error)) throw error;
      return AiLogin.missing((error as Error).message);
    }
  }

  /** 빠른 모델이 쓸 로그인: 이 컴퓨터의 것이 먼저다 (O5a: 팀원의 앱은 서버의 로그인을 받지 못한다) */
  async aiLogin(tool: string, stop?: AbortSignal): ReturnType<MoidaServer['aiLogin']> {
    if (!Object.hasOwn(this.own, tool)) return this.server.aiLogin(tool, stop);
    return { token: this.own[tool] as string, version: null, method: this.ownMethodOf(tool) };
  }

  /** 시간이 지나거나 주인이 토큰을 넣으면 풀리는 실패 */
  private static passing(error: unknown): boolean {
    return (
      error instanceof ServerUnreachable ||
      (error instanceof ToolRefused && error.code !== 'forbidden')
    );
  }
}
