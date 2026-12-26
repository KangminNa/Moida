import { Engines } from '../ai/engines';
// 러너가 빌릴 수 있는 일의 도구를 정한다. 러너는 next_jobs로 가진 것을 알린다:
//   tools        실행할 수 있는 AI CLI (설치돼 있고 러너가 그 도구로 일할 줄 안다)
//   signin_tools 웹 로그인을 대신 돌릴 수 있는 CLI
//   own_logins   러너가 스스로 가진 로그인 (주인 컴퓨터의 환경 변수 등). 서버의 로그인이 없어도 일한다
// 서버는 쓸 수 있는 로그인과 지금 도는 일을 안다. 둘을 합쳐 SQL에서 거르므로, 러너는 할 수 없는 일을 빌렸다 돌려주지 않는다.
// 알리지 않은 값(null)은 거르지 않는다: 도구를 알리기 전의 러너.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 일을 빌려 줄 때만 쓴다
export class LeasePolicy {
  /**
   * 에이전트의 일을 맡길 수 있는 도구.
   * 갱신 토큰이 쓸 때마다 바뀌는 도구(엔진 목록의 rotating)는 로그인 하나로 한 번에 하나만 돈다 (running은 busyOf):
   * 둘이 같은 자격으로 동시에 갱신하면 늦은 쪽이 이미 쓴 갱신 토큰을 내밀어 로그인이 깨진다
   */
  static workTools(
    tools: readonly string[] | null,
    ownLogins: readonly string[],
    usableLogins: readonly string[],
    running: readonly string[],
  ): readonly string[] | null {
    if (tools === null) return null;
    return tools.filter(
      (tool) =>
        (ownLogins.includes(tool) || usableLogins.includes(tool)) &&
        LeasePolicy.canStart(tool, running),
    );
  }

  /**
   * 이 러너에게 바쁜 도구: 서버의 로그인은 공간에서 도는 것 모두, 러너의 자기 로그인은 그 러너가 돌리는 것만 견준다
   * (컴퓨터마다 따로 로그인해 갱신 토큰이 다르다, 2026-12-26)
   */
  static busyOf(
    running: readonly { readonly tool: string; readonly mine: boolean }[],
    ownLogins: readonly string[],
  ): string[] {
    return running.filter((r) => r.mine || !ownLogins.includes(r.tool)).map((r) => r.tool);
  }

  /**
   * Moda에 정한 AI(wanted) 대신 이 컴퓨터에서 쓸 AI. 그 컴퓨터가 wanted를 돌릴 수 있으면(잠깐 바빠도) wanted 그대로고,
   * 없으면 그 컴퓨터에 로그인된 것 가운데 엔진 목록의 첫 것. 둘 다 없으면 null
   */
  static seat(
    wanted: string,
    engines: readonly string[] | null,
    ownLogins: readonly string[],
  ): string | null {
    if (engines === null || engines.includes(wanted)) return wanted;
    return Engines.names().find((n) => ownLogins.includes(n) && engines.includes(n)) ?? null;
  }

  /**
   * 이 도구의 일을 하나 더 시작해도 되는가. busy는 지금 도는 것과 이번에 빌려 준 것의 도구:
   * 한 번의 next_jobs가 여러 개를 빌려 줄 때도 바뀌는 자격의 일은 하나만
   */
  static canStart(tool: string, busy: readonly string[]): boolean {
    return !(Engines.rotating().includes(tool) && busy.includes(tool));
  }

  /** API 키로만 도는 일을 이 엔진으로 빌려 줄 수 있는가: 서버의 API 키 로그인이 있고 러너가 자기 로그인을 쓰지 않을 때 */
  static paidBy(
    engine: string | null,
    ownLogins: readonly string[],
    apiKeyTools: readonly string[],
  ): boolean {
    return engine !== null && apiKeyTools.includes(engine) && !ownLogins.includes(engine);
  }

  /**
   * 바깥 요청의 일을 돌릴 엔진: 고른 엔진이 API 키로 돌면 그대로, 아니면 이 러너가 돌릴 수 있는 첫 API 키 엔진
   * (엔진 목록의 순서). 없으면 null (빌려 주지 않는다)
   */
  static keyEngine(
    engine: string | null,
    ownLogins: readonly string[],
    apiKeyTools: readonly string[],
    workTools: readonly string[] | null,
  ): string | null {
    if (LeasePolicy.paidBy(engine, ownLogins, apiKeyTools)) return engine;
    const runs = (name: string) => workTools === null || workTools.includes(name);
    return (
      Engines.names().find(
        (name) => runs(name) && LeasePolicy.paidBy(name, ownLogins, apiKeyTools),
      ) ?? null
    );
  }

  /** 에이전트 없는 일(배정 · 세션 노트)을 돌릴 서버의 로그인 도구: 엔진 목록의 순서로 쓸 수 있는 첫 것. 없으면 null */
  static serverTool(usableLogins: readonly string[]): string | null {
    return Engines.names().find((name) => usableLogins.includes(name)) ?? null;
  }

  /** 연결 확인을 맡길 수 있는 도구: 실행할 수 있고, 확인할 서버의 로그인이 쓸 수 있는 상태 */
  static testTools(
    tools: readonly string[] | null,
    usableLogins: readonly string[],
  ): readonly string[] | null {
    return tools === null ? null : tools.filter((tool) => usableLogins.includes(tool));
  }
}
