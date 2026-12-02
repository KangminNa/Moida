import type { CapabilityEffect } from './capability';

/** 효과에서 정한 문: 바로 · 바로 하고 알림 · 승인 · 관리자 승인 (검수자 자동 승인 · 대화의 말 승인에 들지 않음) */
export type CapabilityDoor = 'now' | 'notify' | 'approval' | 'owner';

// 능력의 문 (Moida 2 S1, docs/운영.md 8.1): 선언한 효과에서 코어가 정한다. 상태 없음.
// 가장 무거운 효과가 문을 정한다: grant > 바깥으로 나감 > tune > 안쪽.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. CapabilityRegistry · task의 부르기가 쓴다
export class CapabilityGate {
  static readonly NOW: CapabilityDoor = 'now';
  static readonly NOTIFY: CapabilityDoor = 'notify';
  static readonly APPROVAL: CapabilityDoor = 'approval';
  static readonly OWNER: CapabilityDoor = 'owner';
  /** 바깥으로 나가는 효과 (원칙 7) */
  static readonly OUTWARD: readonly CapabilityEffect[] = [
    'publish',
    'deploy',
    'send',
    'delete',
    'outbound',
  ];
  static readonly EFFECTS: readonly CapabilityEffect[] = [
    'read',
    'write',
    'tune',
    ...CapabilityGate.OUTWARD,
    'grant',
  ];

  static of(effects: readonly CapabilityEffect[]): CapabilityDoor {
    if (effects.length === 0) throw new Error('능력의 효과가 비었어요');
    for (const effect of effects)
      if (!CapabilityGate.EFFECTS.includes(effect)) throw new Error(`모르는 효과예요: ${effect}`);
    if (effects.includes('grant')) return CapabilityGate.OWNER;
    if (effects.some((e) => CapabilityGate.OUTWARD.includes(e))) return CapabilityGate.APPROVAL;
    if (effects.includes('tune')) return CapabilityGate.NOTIFY;
    return CapabilityGate.NOW;
  }

  /** 승인을 거치는가 */
  static approves(effects: readonly CapabilityEffect[]): boolean {
    const door = CapabilityGate.of(effects);
    return door === CapabilityGate.APPROVAL || door === CapabilityGate.OWNER;
  }

  /** 읽기만 하는가 (MCP readOnlyHint) */
  static readOnly(effects: readonly CapabilityEffect[]): boolean {
    return effects.every((e) => e === 'read');
  }
}
