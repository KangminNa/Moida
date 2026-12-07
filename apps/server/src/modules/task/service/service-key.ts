import {
  BaseEntity,
  type ColumnRules,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
  type Unchecked,
} from '../../platform';
import type { ServiceKeyNew, ServiceKeyRow } from '../task.tables';
import { ServiceKeyView } from './service-key.view';

// 바깥 연결의 키 하나 (docs/바깥연결.md, 2026-12-07): 관리자가 프로젝트 하나에 만들어 바깥 서비스(내 뉴스레터 서버 등)에 넣는다.
// 키의 원문은 만든 응답에 한 번, 여기에는 sha256만. 끊으면 다시 살리지 않는다 (새로 만든다). 지우지 않는다.
// 웹훅 서명 비밀은 저장하지 않고 서버 키에서 키마다 만든다 (ServiceWebhook.secretOf)
export class ServiceKey extends TableEntity<ServiceKeyRow, ServiceKeyNew> {
  static readonly CHANGED = 'task.service_key.changed';
  static readonly LABEL_MAX = 40;
  /** 프로젝트마다 살아 있는 키 */
  static readonly LIVE_MAX = 5;
  /** 한 달 예산의 끝 (USD) */
  static readonly BUDGET_MAX_USD = 1000;
  static readonly CONCURRENCY_MAX = 3;
  static readonly QUEUE_MAX = 500;

  private static readonly RULES: ColumnRules<ServiceKeyRow> = {
    label: (value) => {
      const label = value.trim();
      if (label.length < 1 || label.length > ServiceKey.LABEL_MAX)
        throw new RuleViolation(`이름은 1~${ServiceKey.LABEL_MAX}자예요`).because('service_label');
      return label;
    },
    webhook_url: (value) => (value === null ? null : ServiceKey.webhook(value)),
    budget_micros: (value) => {
      if (!Number.isInteger(value) || value < 0 || value > ServiceKey.BUDGET_MAX_USD * 1_000_000)
        throw new RuleViolation(`한 달 예산은 0~${ServiceKey.BUDGET_MAX_USD}달러예요`);
      return value;
    },
    concurrency: (value) => {
      if (!Number.isInteger(value) || value < 1 || value > ServiceKey.CONCURRENCY_MAX)
        throw new RuleViolation(`동시에 도는 요청은 1~${ServiceKey.CONCURRENCY_MAX}개예요`);
      return value;
    },
    queue_max: (value) => {
      if (!Number.isInteger(value) || value < 1 || value > ServiceKey.QUEUE_MAX)
        throw new RuleViolation(`기다리는 요청은 1~${ServiceKey.QUEUE_MAX}개까지 정해요`);
      return value;
    },
  };

  static open(
    fields: { spaceId: string; projectId: string; tokenHash: string; requestId: string },
    changes: Partial<Unchecked<ServiceKeyRow>>,
    live: number,
    now: Date,
  ): ServiceKey {
    if (live >= ServiceKey.LIVE_MAX)
      throw new RuleViolation(
        `바깥 연결 키는 프로젝트마다 ${ServiceKey.LIVE_MAX}개까지예요. 쓰지 않는 것을 끊어요`,
      ).because('service_key_max');
    const key = new ServiceKey(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        project_id: fields.projectId,
        label: '',
        token_hash: fields.tokenHash,
        request_id: fields.requestId,
        budget_micros: 0,
        created_at: now,
      },
      true,
    );
    key.accept(changes, ServiceKey.RULES);
    if (key.row.label === '') throw new RuleViolation('이름을 적어요').because('service_label');
    key.record(key.changed());
    return key;
  }

  static restore(row: ServiceKeyRow): ServiceKey {
    return new ServiceKey(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get projectId(): string {
    return this.row.project_id;
  }

  get live(): boolean {
    return this.row.revoked_at === null;
  }

  get budget(): number {
    return this.row.budget_micros;
  }

  get concurrency(): number {
    return this.row.concurrency;
  }

  get queueMax(): number {
    return this.row.queue_max;
  }

  get webhookUrl(): string | null {
    return this.row.webhook_url;
  }

  /** 이름 · 웹훅 · 예산 · 동시 수 · 큐 길이를 고친다. 끊은 키는 409 */
  edit(changes: Partial<Unchecked<ServiceKeyRow>>): void {
    this.assertLive();
    this.accept(changes, ServiceKey.RULES);
    this.record(this.changed());
  }

  /** 끊기: 기다리는 요청은 부르는 쪽(ServiceRunService)이 함께 거둔다. 이미 끊었으면 409 */
  revoke(now: Date): void {
    this.assertLive();
    this.put('revoked_at', now);
    this.record(this.changed());
  }

  assertLive(): void {
    if (!this.live) throw new Conflict('이미 끊은 바깥 연결 키예요');
  }

  view(): ServiceKeyView {
    return new ServiceKeyView(this.row);
  }

  /** 웹훅 주소: https만. 실제로 붙을 때 게이트웨이가 내부망을 막는다 (ServiceWebhookGateway) */
  private static webhook(value: string): string {
    let url: URL;
    try {
      url = new URL(value.trim());
    } catch {
      throw new RuleViolation('웹훅 주소가 주소 모양이 아니에요').because('service_webhook');
    }
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new RuleViolation('웹훅은 https 주소만 받아요').because('service_webhook');
    return url.toString();
  }

  private changed(): DomainEvent {
    return new DomainEvent(ServiceKey.CHANGED, 1, this.row.space_id, {
      keyId: this.id,
      projectId: this.row.project_id,
    });
  }
}
