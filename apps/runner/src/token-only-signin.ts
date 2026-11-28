import type { EngineSignin, SigninPrompt } from './engine-adapter';

/**
 * 웹 로그인이 없는 엔진의 자리 (engines.json의 login.flow token, 2026-11-28 gemini): 로그인은 API 키를 콘솔에 넣거나
 * 러너의 환경 변수로만 한다. 러너는 이 엔진을 웹 로그인 도구(signin_tools)로 알리지 않고(RunnerAbility),
 * 서버도 이 엔진의 웹 로그인을 열지 않는다. 혹시 불리면 시작하기 전에 실패로 끝낸다 (SigninRun)
 */
export class TokenOnlySignin implements EngineSignin {
  readonly flow = 'token';
  readonly args: readonly string[] = [];

  async prepare(): Promise<void> {}

  env(): Readonly<Record<string, string>> {
    return {};
  }

  read(): SigninPrompt | null {
    return null;
  }

  async credential(): Promise<string | null> {
    return null;
  }

  failure(): string | null {
    return null;
  }
}
