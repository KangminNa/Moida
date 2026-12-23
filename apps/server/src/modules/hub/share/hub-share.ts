import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import { HubGrant } from '../grant/hub-grant';
import { SHARE_HAND, SHARE_MODE, type ShareNew, type ShareRow } from '../hub.tables';

/** 주려는 허락 하나 (손 · 대상 · 모드 · 끝나는 때) */
export interface ShareTerms {
  readonly hand: string;
  readonly target: string;
  readonly mode: string;
  readonly until: Date | null;
}

// 허락 하나 (hub.shares, O5b 2026-12-23, docs/팀.md 7장): 컴퓨터의 주인이 팀 사람 하나에게 기한과 함께 준다.
// 손 · 대상의 모양은 권한(HubGrant)과 같다. 셸은 그 컴퓨터의 계정으로 돌아 폴더 밖도 읽을 수 있어 하루 안에 끝난다
export class HubShare extends TableEntity<ShareRow, ShareNew> {
  /** 셸을 허락할 수 있는 가장 긴 시간 ("오늘"은 부르는 쪽의 자정이라 하루보다 짧다) */
  static readonly SHELL_MAX_MS = 24 * 3600_000;

  static open(
    spaceId: string,
    hubId: string,
    personId: string | null,
    terms: ShareTerms,
    now: Date,
  ): HubShare {
    const { hand, mode, until } = terms;
    if (!ValueList.has(SHARE_HAND, hand)) throw new RuleViolation(`모르는 손이에요: ${hand}`);
    if (!ValueList.has(SHARE_MODE, mode)) throw new RuleViolation(`모르는 권한이에요: ${mode}`);
    if (until !== null && until <= now)
      throw new RuleViolation('이미 지난 때예요').because('past_term');
    if (
      hand === 'shell' &&
      (until === null || until.getTime() - now.getTime() > HubShare.SHELL_MAX_MS)
    )
      throw new RuleViolation('셸은 하루까지만 허락할 수 있어요').because('shell_term');
    return new HubShare(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        person_id: personId,
        hand,
        target: HubGrant.targetOf(hand, terms.target),
        mode,
        expires_at: until,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: ShareRow): HubShare {
    return new HubShare(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  /** 이 허락이 그 손 · 대상 · 모드를 덮는가 (기다리는 요청을 함께 끝낸다) */
  covers(hand: string, target: string, mode: string): boolean {
    return (
      this.row.hand === hand &&
      (mode === 'read' || this.row.mode === 'write') &&
      HubGrant.covers(hand, this.row.target, target)
    );
  }

  /** 주인이 Moda에게 준 권한 안에서만 허락한다. 넘으면 422 over_grant */
  assertWithin(grants: readonly HubGrant[]): void {
    const { hand, target, mode } = this.row;
    if (!grants.some((g) => g.allows(hand, target, mode)))
      throw new RuleViolation(
        '이 컴퓨터에서 Moda에게 준 권한보다 넓어요. 먼저 Moda의 권한을 넓혀 주세요',
      ).because('over_grant');
  }

  /** 같은 사람 · 손 · 대상인가 (다시 줄 때 옛 것을 거둔다) */
  sameAs(other: HubShare): boolean {
    return (
      this.row.hub_id === other.row.hub_id &&
      this.row.person_id === other.row.person_id &&
      this.row.hand === other.row.hand &&
      this.row.target === other.row.target
    );
  }

  revoke(now: Date): void {
    if (this.row.revoked_at === null || this.row.revoked_at === undefined)
      this.put('revoked_at', now);
  }
}
