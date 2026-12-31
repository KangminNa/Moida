import { Actor, type ChatTarget, Forbidden, RuleViolation } from '../../platform';
import { HubGrant } from '../grant/hub-grant';
import type { GrantRow, HubRow, ShareRow } from '../hub.tables';
import type { ScriptPlanInput } from './script-plan.input';

/** 맡기기 전에 볼 허브와 그 허브의 살아 있는 권한 (HubQuery.gateOf) */
export interface HubGateRows {
  readonly hub: HubRow;
  readonly grants: readonly GrantRow[];
  /** 남의 컴퓨터면 나에게 온 살아 있는 허락 (O5b). 내 컴퓨터면 null */
  readonly shares: readonly ShareRow[] | null;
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
    files: 'folders',
    shell: 'folders',
    desktop: 'apps',
  } as const;

  /** 한 허브에 쌓아 둘 수 있는 끝나지 않은 스크립트 수 (하나가 돌고 나머지는 줄 선다) */
  static readonly BUSY_MAX = 5;
  /** 허브가 서버의 빠른 모델을 쓴다고 알린 이름 (T2 2026-12-18): 서버 러너가 물으러 와야 준비된 것 */
  static readonly SERVER_L2 = 'server';

  /** 한 사람이 남의 컴퓨터 하나에 쌓아 둘 수 있는 스크립트 수 (O5b) */
  static readonly GUEST_MAX = 2;
  /** 그 컴퓨터의 Claude 로그인으로 화면을 보는 동작: 남의 구독을 쓰게 되어 허락으로도 열지 않는다 (원칙 9) */
  private static readonly MODEL_VERBS: readonly string[] = ['desktop.do'];
  /** 허락이 끝난 뒤에도 남거나 주인의 것을 건드리는 동작. 앱도 같은 목록을 막는다 (Verb.ownerOnly) */
  private static readonly OWNER_VERBS: readonly string[] = [
    'shell.start',
    'shell.peek',
    'shell.stop',
    'shell.shot',
    'shell.page',
    'shell.problems',
    'files.send',
    'files.receive',
    'desktop.site.learn',
    'desktop.site.call',
    'desktop.site.teach',
  ];

  /**
   * 맡길 허브 (T3 2026-12-18, docs/허브.md 5b장). 대화가 컴퓨터를 골랐으면 hub_id를 비워도 그 컴퓨터.
   * 대화가 이 서버거나 대화의 일이 아니면 hub_id를 적어야 한다 (no_hub)
   */
  static pick(asked: string | null, chat: ChatTarget | null): string {
    const hubId = asked ?? chat?.hubId ?? null;
    if (hubId === null)
      throw new RuleViolation(
        '이 대화는 이 서버에서 해요. 컴퓨터에 맡기려면 hub_list로 고른 hub_id를 적어요',
      ).because('no_hub');
    return hubId;
  }

  /** 대화가 고른 컴퓨터가 아니면 허락받은 남의 컴퓨터만 된다 (O5b). 내 다른 컴퓨터는 other_hub */
  static assertAimed(rows: HubGateRows, chat: ChatTarget | null): void {
    const chosen = chat?.hubId ?? null;
    if (chosen !== null && rows.hub.id !== chosen && rows.shares === null)
      throw new RuleViolation(
        '이 대화는 고른 컴퓨터에서만 해요. hub_id를 비우거나 그 컴퓨터로 적어요',
      ).because('other_hub');
  }

  /**
   * 남의 컴퓨터에 맡겨도 되는가 (O5b, docs/팀.md 7장). check보다 먼저 본다: 허락의 범위 → 열지 않는 동작 → 허락을 모르는 옛 앱
   * → 내 줄이 GUEST_MAX개. 읽기 · 쓰기와 기한은 앱이 동작마다 다시 본다
   */
  static checkGuest(rows: HubGateRows, plan: ScriptPlanInput, able: boolean, open: number): void {
    const { hub, shares } = rows;
    if (shares === null) return;
    for (const hand of plan.scope.hands) {
      const denied = ScriptGate.denied(shares, hand, plan);
      if (denied !== null)
        throw new Forbidden(
          Actor.AGENT,
          `${hub.name}에서 허락받지 않은 것이에요: ${denied}. 사람이 웹의 컴퓨터 화면에서 요청해야 해요`,
        ).because('not_shared');
    }
    ScriptGate.assertGuestSteps(plan.verbs, plan.needsL2);
    if (!able)
      throw new RuleViolation(
        `${hub.name}의 Moida 앱이 옛 버전이거나 꺼져 있어요. 그 컴퓨터에서 앱을 켜고 업데이트해야 해요`,
      ).because('old_app');
    if (open >= ScriptGate.GUEST_MAX)
      throw new RuleViolation(
        `${hub.name}에 맡긴 것이 ${open}개 남았어요. 끝나거나 멈춘 뒤에 맡겨요`,
      ).because('busy');
  }

  /** 남이 시킨 스크립트의 단계 (처음 · hub_reply): 그 컴퓨터의 모델을 쓰는 것과 주인만 하는 것은 안 된다 */
  static assertGuestSteps(verbs: readonly string[], needsL2: boolean): void {
    if (needsL2 || verbs.some((v) => ScriptGate.MODEL_VERBS.includes(v)))
      throw new RuleViolation(
        '남의 컴퓨터에서는 그 컴퓨터의 AI를 쓰지 않아요. hub_look으로 보고 hub_act로 직접 해요',
      ).because('guest_no_model');
    const own = verbs.find((v) => ScriptGate.OWNER_VERBS.includes(v));
    if (own !== undefined)
      throw new RuleViolation(`${own}는 컴퓨터의 주인만 해요`).because('owner_only');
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
    const usable = grants.filter((g) => g.revoked_at === null && g.local_off_at === null);
    const denied = ScriptGate.denied(usable, hand, plan);
    if (denied !== null)
      throw new RuleViolation(
        `${hand} 권한이 없어요${denied === hand ? '' : `: ${denied}`}. 웹의 컴퓨터 화면에서 사람이 줘야 해요`,
      ).because('permission');
  }

  /**
   * 준 것(권한 · 허락)이 덮지 못하는 첫 대상. 대상을 적지 않았으면 손 전체가 있어야 하고 없으면 손 이름, 모두 덮으면 null.
   * 사이트(scope.sites)는 권한이 아니라 범위라 허브가 브라우저 창의 지금 주소로 본다 (H4f)
   */
  private static denied(
    given: readonly Pick<GrantRow, 'hand' | 'target'>[],
    hand: string,
    plan: ScriptPlanInput,
  ): string | null {
    const mine = given.filter((g) => g.hand === hand);
    if (mine.some((g) => g.target === '')) return null;
    const key = ScriptGate.TARGETS[hand as keyof typeof ScriptGate.TARGETS];
    const targets = key ? plan.scope[key] : [];
    if (targets.length === 0) return hand;
    return targets.find((t) => !mine.some((g) => HubGrant.covers(hand, g.target, t))) ?? null;
  }
}
