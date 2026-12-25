import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import { GRANT_HAND, GRANT_MODE, type GrantNew, type GrantRow } from '../hub.tables';

// 허브 권한 하나 (hub.grants, H1 2026-12-17): 사람이 웹에서 컴퓨터마다 준다 (원칙 7: 권한은 사람).
// 손(files · shell · desktop) × 대상(빈칸이면 그 손 전체, 아니면 폴더 · 앱 하나) × 읽기 · 쓰기.
// browser 손의 권한은 새로 주지 않는다 (H4f 2026-12-18: 브라우저는 desktop 손의 앱 chrome · msedge · Google Chrome으로). 옛 줄은 그대로 읽힌다
// 준 권한은 그 컴퓨터의 앱에서 사람이 허용해야 켜진다(confirmed_at, 5z-4장): 웹 화면은 로그인한 브라우저를 다루는 Moda도 누를 수 있다
// 거두기(revoked)는 웹에서만, 그 컴퓨터의 사람은 "여기서 끄기"(local_off)만 하고 다시 켜기는 웹에서만 (docs/허브.md 6장)
export class HubGrant extends TableEntity<GrantRow, GrantNew> {
  static open(
    spaceId: string,
    hubId: string,
    hand: string,
    target: string,
    mode: string,
    now: Date,
    /** 그 컴퓨터에서 허용해야 켜지는가 */
    asks = false,
  ): HubGrant {
    if (!ValueList.has(GRANT_HAND, hand)) throw new RuleViolation(`모르는 손이에요: ${hand}`);
    if (hand === 'browser')
      throw new RuleViolation('브라우저는 화면 손(desktop)의 앱으로 줘요 (예: chrome)');
    if (!ValueList.has(GRANT_MODE, mode)) throw new RuleViolation(`모르는 권한이에요: ${mode}`);
    return new HubGrant(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        hand,
        target: HubGrant.targetOf(hand, target),
        mode,
        created_at: now,
        confirmed_at: asks ? null : now,
      },
      true,
    );
  }

  static restore(row: GrantRow): HubGrant {
    return new HubGrant(row);
  }

  /**
   * 대상을 손마다 같은 모양으로: browser는 호스트(소문자, 주소를 넣어도 호스트만), files · shell은 / 로 끝나지 않는 절대 경로,
   * desktop은 앱 이름. 빈칸이면 손 전체
   */
  static targetOf(hand: string, raw: string): string {
    const text = raw.trim();
    if (text === '') return '';
    if (hand === 'browser') {
      const host = (text.includes('://') ? HubGrant.hostOf(text) : text).toLowerCase();
      if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes('.'))
        throw new RuleViolation('사이트는 호스트 이름이어야 해요 (예: mail.google.com)');
      return host;
    }
    if (hand === 'files' || hand === 'shell') {
      const path = text.replace(/\\/g, '/').replace(/\/+$/, '');
      if (!/^(\/|[A-Za-z]:\/)/.test(`${path}/`) || path.split('/').includes('..'))
        throw new RuleViolation('폴더는 절대 경로여야 해요 (.. 없이)');
      return path === '' ? '/' : path;
    }
    if (text.length > 100) throw new RuleViolation('앱 이름은 100자까지예요');
    return text;
  }

  /** 거둔다 (웹의 관리자). 이미 거뒀으면 그대로 */
  revoke(now: Date): void {
    if (this.row.revoked_at === null || this.row.revoked_at === undefined)
      this.put('revoked_at', now);
  }

  /** 그 컴퓨터에서 껐다 (허브가 알린 것). 거둔 권한은 그대로 */
  turnOffLocally(now: Date): void {
    if (this.row.revoked_at) return;
    if (this.row.local_off_at === null || this.row.local_off_at === undefined)
      this.put('local_off_at', now);
  }

  /** 그 컴퓨터의 사람이 답했다. 기다리던 권한만: 거절이면 거둔다 */
  answer(ok: boolean, now: Date): void {
    if (this.row.revoked_at || this.row.confirmed_at) return;
    if (ok) this.put('confirmed_at', now);
    else this.revoke(now);
  }

  /** 그 컴퓨터에서 끈 것을 웹에서 다시 켠다. asks면 그 컴퓨터에서 다시 허용해야 한다 */
  turnOn(asks: boolean): void {
    if (this.row.revoked_at) throw new RuleViolation('거둔 권한은 다시 켤 수 없어요. 새로 주세요');
    if (this.row.local_off_at === null) return;
    this.put('local_off_at', null);
    if (asks) this.put('confirmed_at', null);
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 같은 허브 · 손 · 대상인가 (주기에서 옛 권한을 거둘 때) */
  sameAs(other: HubGrant): boolean {
    return (
      this.row.hub_id === other.row.hub_id &&
      this.row.hand === other.row.hand &&
      this.row.target === other.row.target
    );
  }

  /** 이 권한이 손 · 대상 · 모드를 덮는가 (끈 권한 · 답을 기다리는 권한은 아니다). 빈 대상은 손 전체라 전체 권한만 덮는다 */
  allows(hand: string, target: string, mode: string): boolean {
    return (
      this.row.local_off_at === null &&
      this.row.confirmed_at !== null &&
      this.row.hand === hand &&
      (mode === 'read' || this.row.mode === 'write') &&
      HubGrant.covers(hand, this.row.target, target)
    );
  }

  /** 준 대상이 원하는 대상을 덮는가: 폴더는 같은 폴더나 그 안, 앱은 같은 이름, 빈칸은 손 전체 */
  static covers(hand: string, given: string, wanted: string): boolean {
    if (given === '') return true;
    if (wanted.trim() === '') return false;
    let target: string;
    try {
      target = HubGrant.targetOf(hand, wanted);
    } catch {
      return false;
    }
    if (hand === 'desktop') return target.toLowerCase() === given.toLowerCase();
    return target === given || target.startsWith(given === '/' ? '/' : `${given}/`);
  }

  belongsTo(hubId: string): boolean {
    return this.row.hub_id === hubId;
  }

  private static hostOf(url: string): string {
    try {
      return new URL(url).hostname;
    } catch {
      throw new RuleViolation('읽을 수 없는 주소예요');
    }
  }
}
