import { type ChatTarget, RuleViolation } from '../../platform';
import { HubGrant } from '../grant/hub-grant';
import type { GrantRow, HubRow } from '../hub.tables';
import type { ScriptPlanInput } from './script-plan.input';

/** 맡기기 전에 볼 허브와 그 허브의 살아 있는 권한 (HubQuery.gateOf) */
export interface HubGateRows {
  readonly hub: HubRow;
  readonly grants: readonly GrantRow[];
}

// 스크립트를 허브에 맡겨도 되는가 (H1 2026-12-17, docs/허브.md 5장). 보내기 전에 서버가 먼저 거른다.
// 차례: permission(손 · 대상의 권한) → offline(연결 없음) → paused(사람이 멈춤) → l2_unavailable(intent 단계인데 L2가 없음)
// → busy(끝나지 않은 스크립트가 BUSY_MAX개, 미리 보기 빼고. 허브는 하나씩 돌고 나머지는 줄 선다, H3c).
// 권한은 사람이 준 것(revoked · local_off가 아닌 것)만 센다. 서버는 손 · 대상까지만 보고 읽기 · 쓰기는 허브가 동작마다 본다
// (H3 2026-12-17: 서버는 intent 단계가 무엇을 할지 모르고, 셸은 명령에 따라 읽기 · 쓰기가 갈린다). 허브는 모든 검사를 다시 한다
// biome-ignore lint/complexity/noStaticOnlyClass: 판단 한 곳
export class ScriptGate {
  /** 손마다 범위의 어느 칸이 대상인가 */
  private static readonly TARGETS = {
    browser: 'sites',
    files: 'folders',
    shell: 'folders',
    desktop: 'apps',
  } as const;

  /** 한 허브에 쌓아 둘 수 있는 끝나지 않은 스크립트 수 (하나가 돌고 나머지는 줄 선다) */
  static readonly BUSY_MAX = 5;
  /** 허브가 서버의 빠른 모델을 쓴다고 알린 이름 (T2 2026-12-18): 서버 러너가 물으러 와야 준비된 것 */
  static readonly SERVER_L2 = 'server';

  /**
   * 맡길 허브 (T3 2026-12-18, docs/허브.md 5b장). 대화가 컴퓨터를 골랐으면 hub_id를 비워도 그 컴퓨터, 다른 컴퓨터는 other_hub.
   * 대화가 이 서버거나 대화의 일이 아니면 hub_id를 적어야 한다 (no_hub)
   */
  static pick(asked: string | null, chat: ChatTarget | null): string {
    const chosen = chat?.hubId ?? null;
    if (chosen !== null && asked !== null && asked !== chosen)
      throw new RuleViolation(
        '이 대화는 관리자가 고른 컴퓨터에서만 해요. hub_id를 비우거나 그 컴퓨터로 적어요',
      ).because('other_hub');
    const hubId = asked ?? chosen;
    if (hubId === null)
      throw new RuleViolation(
        '이 대화는 이 서버에서 해요. 컴퓨터에 맡기려면 hub_list로 고른 hub_id를 적어요',
      ).because('no_hub');
    return hubId;
  }

  static check(
    rows: HubGateRows,
    online: boolean,
    plan: ScriptPlanInput,
    dryRun: boolean,
    open: number,
    serverL2 = false,
  ): void {
    for (const hand of plan.scope.hands) ScriptGate.allowHand(rows.grants, hand, plan);
    if (!online)
      throw new RuleViolation(`${rows.hub.name}가 연결되어 있지 않아요`).because('offline');
    if (rows.hub.paused)
      throw new RuleViolation(`${rows.hub.name}에서 멈춰 두었어요`).because('paused');
    const l2 = rows.hub.l2_ready && (rows.hub.l2_model !== ScriptGate.SERVER_L2 || serverL2);
    if (plan.needsL2 && !l2)
      throw new RuleViolation(
        `${rows.hub.name}의 빠른 모델이 준비되지 않았어요. exact 단계만 쓸 수 있어요`,
      ).because('l2_unavailable');
    if (!dryRun && open >= ScriptGate.BUSY_MAX)
      throw new RuleViolation(
        `${rows.hub.name}에 끝나지 않은 스크립트가 ${open}개예요. 끝나거나 멈춘 뒤에 맡겨요`,
      ).because('busy');
  }

  private static allowHand(grants: readonly GrantRow[], hand: string, plan: ScriptPlanInput): void {
    const usable = grants.filter(
      (g) => g.hand === hand && g.revoked_at === null && g.local_off_at === null,
    );
    if (usable.some((g) => g.target === '')) return;
    const key = ScriptGate.TARGETS[hand as keyof typeof ScriptGate.TARGETS];
    const targets = key ? plan.scope[key] : [];
    const denied =
      targets.length === 0
        ? hand
        : targets.find((t) => !usable.some((g) => ScriptGate.covers(hand, g.target, t)));
    if (denied !== undefined)
      throw new RuleViolation(
        `${hand} 권한이 없어요${denied === hand ? '' : `: ${denied}`}. 웹의 컴퓨터 화면에서 사람이 줘야 해요`,
      ).because('permission');
  }

  /** 권한의 대상이 범위의 대상을 덮는가: 사이트는 같은 호스트나 그 하위, 폴더는 같은 폴더나 그 안, 앱은 같은 이름 */
  private static covers(hand: string, granted: string, wanted: string): boolean {
    let target: string;
    try {
      target = HubGrant.targetOf(hand, wanted);
    } catch {
      return false;
    }
    if (hand === 'browser') return target === granted || target.endsWith(`.${granted}`);
    if (hand === 'desktop') return target.toLowerCase() === granted.toLowerCase();
    return target === granted || target.startsWith(granted === '/' ? '/' : `${granted}/`);
  }
}
