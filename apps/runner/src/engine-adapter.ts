import type { ChildExit } from './ai-process';
import type { AiTool } from './ai-tool';
import { ClaudeEngine } from './claude-cli';
import type { CliSessions } from './cli-sessions';
import { CodexEngine } from './codex-cli';
import { GeminiEngine } from './gemini-cli';
import type { PhotoSight } from './job-photos';
import type { RunnerConfig } from './runner-config';

/** 로그인 명령의 화면에서 꺼낸 것: 주인에게 보일 주소와 (있으면) 한 번 쓰는 코드 */
export interface SigninPrompt {
  readonly url: string;
  readonly userCode: string | null;
}

/**
 * 엔진 하나의 웹 로그인 (SigninRun이 공통 단계를 돌리고 엔진만의 것을 묻는다).
 * 화면은 비밀이다: 정해진 모양의 값만 꺼내고, 화면의 글은 어디에도 보내거나 적지 않는다.
 */
export interface EngineSignin {
  /**
   * engines.json의 login.flow. paste_code: 주인이 받은 코드를 붙여 넣는다, device_code: 주인이 주소에서 코드를 넣는다,
   * token: 웹 로그인 없이 API 키만 (TokenOnlySignin, 2026-11-28 gemini)
   */
  readonly flow: 'paste_code' | 'device_code' | 'token';
  /** 로그인 명령의 인자 */
  readonly args: readonly string[];
  /** 로그인 명령을 띄우기 전에 빈 설정 폴더에 쓸 것 */
  prepare(configDir: string): Promise<void>;
  /** 설정 폴더를 알리는 환경 변수 */
  env(configDir: string): Readonly<Record<string, string>>;
  /** 끝까지 그려진 주소(와 코드). 아직이면 null */
  read(screenText: string): SigninPrompt | null;
  /** 받은 자격. 아직 없으면 null. exitedOk: 명령이 코드 0으로 끝났다 */
  credential(screenText: string, configDir: string, exitedOk: boolean): Promise<string | null>;
  /** 이 엔진만의 실패 문구. 없으면 null (공통 문구). how: "코드 1" · "신호 SIGTERM" */
  failure(exit: ChildExit, typed: boolean, how: string): string | null;
}

/**
 * 러너가 일할 줄 아는 구독 CLI 하나 (리팩토링 E2). 이름 · 강도 · 로그인 방식은 서버의 엔진 목록
 * (apps/server/src/modules/task/engines.json)과 같다 (engine-adapter.test). 러너의 공통 코드는 이름을 보지 않고 어댑터에 묻는다.
 */
export interface EngineAdapter {
  /** engines.json의 이름 */
  readonly name: string;
  /** CLI가 받는 생각 강도. 모르는 값은 넘기지 않고 CLI의 기본으로 */
  readonly efforts: readonly string[];
  /** 실행 파일 경로를 주는 환경 변수와 기본값 */
  readonly bin: { readonly env: string; readonly fallback: string };
  /** 러너가 스스로 가질 수 있는 로그인의 환경 변수. 없으면 null */
  readonly ownLogin: string | null;
  /** 쓸 때마다 바뀌는 로그인을 둔 파일을 알리는 환경 변수 (Moida 앱 안의 러너). 없으면 null */
  readonly ownFile: string | null;
  /** 그 로그인의 방식 (2026-12-01): Claude의 setup-token은 구독, Gemini의 키는 API 키 */
  readonly ownMethod: string;
  /** CLI가 세션 파일을 두는 법 (남기고 재개하는 엔진만, 2026-11-17 · Codex는 2026-12-30). null이면 늘 새로 시작한다 */
  readonly sessions: CliSessions | null;
  /** 일하는 도중에 온 말을 듣는 가장 옛 CLI 버전 (이어서 말하기, 2026-12-29). 없으면 듣지 못하는 엔진 */
  readonly hearsFrom?: readonly number[];
  /** 터미널에서 연 세션을 파일로 갈라 여는 가장 옛 CLI 버전 (허브.md 5p-7). 없으면 열지 못하는 엔진 */
  readonly forksFrom?: readonly number[];
  /**
   * 대화에 넣은 사진을 보는 법 (대화에 사진 넣기 ②-b): read 받은 파일을 읽는다 · attach 지시에 붙인다.
   * null이면 보지 못한다 (러너가 받지 않고 지시문에 받지 못한 사진으로 적는다)
   */
  readonly photos: PhotoSight | null;
  /** 일의 자격으로 실행 어댑터를 만든다 (일마다 새로). method: 자격이 구독 로그인인지 API 키인지 (AiLogin) */
  tool(credential: string, config: RunnerConfig, method?: string): AiTool;
  readonly signin: EngineSignin;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 엔진 이름에서 어댑터를 고르는 한 곳
export class EngineAdapters {
  /** engines.json과 같은 순서 */
  private static readonly ALL: readonly EngineAdapter[] = [
    new ClaudeEngine(),
    new CodexEngine(),
    new GeminiEngine(),
  ];

  /** 모르는 엔진이면 null */
  static of(name: string): EngineAdapter | null {
    return EngineAdapters.ALL.find((engine) => engine.name === name) ?? null;
  }

  /** 이 러너가 돌리지 못하는 엔진이면 그 까닭 (일을 시작하지 않고 실패로 낸다). 아니면 null */
  static refusal(name: string): string | null {
    return EngineAdapters.of(name) === null ? `${name}는 아직 러너가 지원하지 않아요` : null;
  }

  /** 그 버전의 CLI("2.1.302 (Claude Code)", "codex-cli 0.164.0")가 도중에 온 말을 듣는가 */
  static hears(engine: EngineAdapter, version: string | null): boolean {
    return EngineAdapters.since(engine.hearsFrom, version);
  }

  /** 그 버전의 CLI가 터미널의 세션을 갈라 여는가 */
  static forks(engine: EngineAdapter, version: string | null): boolean {
    return EngineAdapters.since(engine.forksFrom, version);
  }

  private static since(from: readonly number[] | undefined, version: string | null): boolean {
    const [, ...parts] = /(?:^|\s)(\d+)\.(\d+)\.(\d+)/.exec(version ?? '') ?? [];
    if (!from || parts.length === 0) return false;
    const at = parts.map(Number).findIndex((part, i) => part !== from[i]);
    return at < 0 || Number(parts[at]) > Number(from[at]);
  }

  static names(): readonly string[] {
    return EngineAdapters.ALL.map((engine) => engine.name);
  }

  static list(): readonly EngineAdapter[] {
    return EngineAdapters.ALL;
  }

  /** 러너가 스스로 가진 로그인의 방식 (2026-12-01). 모르는 엔진은 구독 */
  static ownMethodOf(name: string): string {
    return EngineAdapters.of(name)?.ownMethod ?? 'subscription';
  }

  /** 러너가 로그인 명령을 대신 돌리는 웹 로그인이 있는가 (token 흐름은 없다) */
  static signsIn(engine: EngineAdapter): boolean {
    return engine.signin.flow !== 'token';
  }
}
