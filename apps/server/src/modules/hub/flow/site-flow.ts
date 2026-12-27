import { type ArrivalStanding, TableEntity } from '../../platform';
import type { SiteFlowNew, SiteFlowRow, SiteFlowState } from '../hub.tables';

/** 앱이 켠 것 (flow.state) */
export interface SiteFlowGiven {
  readonly site: string;
  readonly name: string;
  readonly api: string;
  readonly key: string;
  readonly everyMinutes: number;
}

// 컴퓨터의 앱이 새것을 확인하는 사이트 하나 (hub.site_flows, 2026-12-27, docs/허브.md 8p장).
// 언제 돌고 무엇을 할지는 task의 스케줄(계기 arrive)이고, 여기에는 앱이 알린 모습과 켬 · 끔의 사본이 있다
export class SiteFlow extends TableEntity<SiteFlowRow, SiteFlowNew> {
  static readonly MAX = 5;
  /** 사람이 손대야 풀리는 까닭 */
  static readonly LOGIN = 'login';

  static open(spaceId: string, hubId: string, id: string, chatId: string, now: Date): SiteFlow {
    return new SiteFlow(
      {
        id,
        space_id: spaceId,
        hub_id: hubId,
        chat_id: chatId,
        site: '',
        name: '',
        api: '',
        key: '',
        every_minutes: 5,
        is_on: true,
        state: 'watching',
        reason: null,
        told: true,
        removed_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: SiteFlowRow): SiteFlow {
    return new SiteFlow(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get chatId(): string {
    return this.row.chat_id;
  }

  get site(): string {
    return this.row.site;
  }

  get name(): string {
    return this.row.name;
  }

  get standing(): ArrivalStanding {
    if (this.row.removed_at) return 'gone';
    return this.row.is_on ? 'on' : 'off';
  }

  /** 사람이 봐야 다시 도는가: 로그아웃됐거나, 사이트가 바뀌어 다시 배워야 한다 */
  get stuck(): 'login' | 'stopped' | null {
    if (this.standing !== 'on') return null;
    if (this.row.state === 'stopped') return 'stopped';
    return this.row.state === 'paused' && this.row.reason === SiteFlow.LOGIN ? 'login' : null;
  }

  /** 세션에서 켰다 · 바꿨다. 지웠던 것이면 되살린다 */
  start(given: SiteFlowGiven, chatId: string, now: Date): void {
    this.put('site', given.site);
    this.put('name', given.name);
    this.put('api', given.api);
    this.put('key', given.key);
    this.put('every_minutes', given.everyMinutes);
    this.put('chat_id', chatId);
    this.put('removed_at', null);
    this.stand('on', now);
  }

  /** 켬 · 끔 · 지움을 맞춘다 */
  stand(standing: ArrivalStanding, now: Date): void {
    this.put('is_on', standing === 'on');
    if (standing === 'gone') this.put('removed_at', now);
    this.put('told', true);
    this.put('updated_at', now);
  }

  /** 웹에서 바꿨다: 앱에 알릴 것이 생긴다 */
  switched(standing: ArrivalStanding, now: Date): void {
    this.stand(standing, now);
    this.put('told', false);
  }

  /** 앱에 알렸다 */
  delivered(): void {
    this.put('told', true);
  }

  /** 앱이 알린 모습. 켬 · 끔은 여기서 바꾸지 않는다 */
  report(state: SiteFlowState, reason: string | null, now: Date): void {
    this.put('state', state);
    this.put('reason', reason);
    this.put('updated_at', now);
  }
}
