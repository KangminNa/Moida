import { BaseRequest, type ColumnReaders, type Unchecked } from '../../platform';
import type { ServiceKeyRow } from '../task.tables';
import { ServiceKey } from './service-key';

// 바깥 연결 키 입력의 모양 (docs/바깥연결.md, 2026-12-07). 뜻(https · 범위)은 ServiceKey의 RULES가 검사한다

/** 관리자가 정하는 칸. 웹훅은 null · ""이면 떼기, 예산은 달러를 micros로 */
const COLUMNS: ColumnReaders<ServiceKeyRow> = {
  label: (f, n) => f.text(n, ServiceKey.LABEL_MAX),
  webhook_url: (f, n) => f.optionalText(n, 500),
  budget_micros: (f) => f.integer('budgetUsd', 0, ServiceKey.BUDGET_MAX_USD) * 1_000_000,
  concurrency: (f, n) => f.integer(n, 1, ServiceKey.CONCURRENCY_MAX),
  queue_max: (f, n) => f.integer(n, 1, ServiceKey.QUEUE_MAX),
};

/** 예산은 budgetUsd(정수 달러)로 받는다 */
function columnsOf(raw: unknown): unknown {
  const body = (raw ?? {}) as Record<string, unknown>;
  return 'budgetUsd' in body ? { ...body, budgetMicros: body.budgetUsd } : body;
}

/** POST api/projects/:id/service-keys { requestId, label, budgetUsd, webhookUrl?, concurrency?, queueMax? } */
export class CreateServiceKeyInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fields: Partial<Unchecked<ServiceKeyRow>>,
  ) {
    super();
  }

  static from(raw: unknown): CreateServiceKeyInput {
    return BaseRequest.read(
      columnsOf(raw),
      (f) =>
        new CreateServiceKeyInput(
          f.uuid('requestId'),
          f.columns(COLUMNS, ['label', 'budget_micros']),
        ),
    );
  }
}

/** PATCH api/service-keys/:id { version, label?, budgetUsd?, webhookUrl?, concurrency?, queueMax? } */
export class UpdateServiceKeyInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<ServiceKeyRow>>,
  ) {
    super();
  }

  static from(id: string, raw: unknown): UpdateServiceKeyInput {
    return BaseRequest.read(
      { ...(columnsOf(raw) as object), id },
      (f) => new UpdateServiceKeyInput(f.uuid('id'), f.version(), f.columns(COLUMNS)),
    );
  }
}

/** 키 id (주소의 :id) */
export class ServiceKeyIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): ServiceKeyIdInput {
    return BaseRequest.read({ id }, (f) => new ServiceKeyIdInput(f.uuid('id')));
  }
}
