import type { SettingChangeLine } from '../../platform';

// 훅은 조이기만 Moda가 정한다 (원칙 7, 2026-12-09). 상태 없음.
// 훅 설정 바꾸기의 줄(before → after)이 before_tool 규칙만 바꾸고, 있던 규칙을 하나도 빼거나 풀지 않을 때만 조이기다:
// 같은 규칙(도구 · 조건 · 까닭)이 그대로 남거나 ask → block으로만 바뀌고, 새 규칙은 무엇이든 더해도 된다.
// 명령(on_start · after_change · before_finish)은 칸 안에서 무엇이든 돌릴 수 있어 늘 사람이 정한다.
// 반영할 때 HookService.applySetting이 지금 값이 before와 같은지 다시 보므로, 그 사이 사람이 바꾼 것을 덮지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ModaApprove가 쓴다
export class HookTighten {
  static readonly SETTING = 'hooks';
  private static readonly RULES = 'before_tool';

  /** 설정 바꾸기 결재의 payload가 훅을 조이기만 하는가 */
  static only(payload: unknown): boolean {
    if (!HookTighten.isRecord(payload) || payload.setting !== HookTighten.SETTING) return false;
    const lines = Array.isArray(payload.changes) ? payload.changes : [];
    if (lines.length === 0) return false;
    return lines.every((line) => HookTighten.tightens(line));
  }

  private static tightens(line: unknown): boolean {
    if (!HookTighten.isRecord(line)) return false;
    const { field, before, after } = line as Partial<SettingChangeLine>;
    if (field !== HookTighten.RULES) return false;
    if (!Array.isArray(after)) return false;
    const was = Array.isArray(before) ? before : [];
    const kept = new Map<string, string>();
    for (const rule of after) {
      if (!HookTighten.isRecord(rule)) return false;
      kept.set(HookTighten.key(rule), String(rule.action));
    }
    return was.every((rule) => {
      if (!HookTighten.isRecord(rule)) return false;
      const now = kept.get(HookTighten.key(rule));
      return now === 'block' || (now === 'ask' && rule.action === 'ask');
    });
  }

  /** 규칙을 알아보는 값: 도구 · 조건(키 순서 무관) · 까닭. 동작은 빼고 견준다 */
  private static key(rule: Readonly<Record<string, unknown>>): string {
    const match = HookTighten.isRecord(rule.match) ? rule.match : {};
    const pairs = Object.keys(match)
      .sort()
      .map((k) => [k, String(match[k])]);
    return JSON.stringify([String(rule.tool), pairs, String(rule.reason ?? '')]);
  }

  private static isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }
}
