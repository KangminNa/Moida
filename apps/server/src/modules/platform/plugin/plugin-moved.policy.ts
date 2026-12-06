import type { PluginSettingSpec } from './plugin-manifest';

// 목록 파일의 moved (플러그인 API 0.30, 2026-12-06 M1): 설정에서 뺀 이름 → "credential:<종류>".
// 서버가 시작할 때 PluginService.adoptMoved가 남은 옛 값을 코어의 자격(platform Credentials)으로 넘기고 지운다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 목록 파일 읽기의 한 갈래 (PluginCapabilities처럼 따로)
export class PluginMoved {
  /** 설정 키와 같은 모양 (camelCase, 40자) */
  private static readonly KEY = /^[a-z][a-zA-Z0-9]{0,39}$/;

  /** 옛 키 → 자격 종류. 지금 설정에 있는 이름 · uses에 없는 credential은 problems에 */
  static of(
    raw: unknown,
    settings: readonly PluginSettingSpec[],
    uses: ReadonlySet<string>,
    problems: string[],
  ): ReadonlyMap<string, string> {
    const moved = new Map<string, string>();
    for (const [key, to] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
      const target = String(to);
      if (!PluginMoved.KEY.test(key) || settings.some((s) => s.key === key))
        problems.push(`moved의 "${key}"는 지금 설정에 없는 camelCase 이름이어야 해요`);
      else if (!target.startsWith('credential:') || !uses.has(target))
        problems.push(`moved의 "${key}"는 uses에 있는 credential:<종류>로만 옮겨요`);
      else moved.set(key, target.slice('credential:'.length));
    }
    return moved;
  }
}
