import {
  BaseEntity,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
  ValueList,
} from '../../platform';
import {
  SERVICE_RUN_FORMAT,
  type ServiceRunNew,
  type ServiceRunRow,
  type ServiceRunStatus,
} from '../task.tables';
import { JsonShape } from './json-shape.policy';
import { ServiceRunView } from './service-run.view';

/** 바깥 서비스가 보낸 요청의 본문 (ServiceRunInput이 모양을 본다) */
export interface ServiceRunAsk {
  readonly requestId: string;
  readonly instruction: string;
  readonly label: string | null;
  readonly input: unknown;
  readonly format: string;
  /** 완료 조건 · 하지 말 것 (검토 루프의 기준) */
  readonly doneWhen: readonly string[];
  readonly mustNot: readonly string[];
  /** 답의 JSON 모양 (format json만, JsonShape) */
  readonly schema: unknown;
}

// 바깥 요청 하나 = 큐의 한 줄 (docs/바깥연결.md, 2026-12-07). queued → running(대화 하나를 열어 Moda 에이전트가 맡음) →
// done · failed, 어디서나 cancelled, 기다리다 하루가 지나면 expired. 끝나면 task.service_run.finished로 웹훅을 보낸다
export class ServiceRun extends TableEntity<ServiceRunRow, ServiceRunNew> {
  static readonly FINISHED = 'task.service_run.finished';
  /** 기다릴 수 있는 시간: 지나면 expired */
  static readonly WAIT_MS = 24 * 3600_000;
  static readonly ERROR_MAX = 300;
  private static readonly OPEN: readonly ServiceRunStatus[] = ['queued', 'running'];

  static open(spaceId: string, keyId: string, ask: ServiceRunAsk, bodyHash: string, now: Date) {
    if (!ValueList.has(SERVICE_RUN_FORMAT, ask.format))
      throw new RuleViolation(`format은 ${SERVICE_RUN_FORMAT.join(' · ')} 중 하나예요`);
    if (ask.schema !== null) {
      if (ask.format !== 'json')
        throw new RuleViolation('output.schema는 format json에만 둬요').because('output_schema');
      JsonShape.assertSchema(ask.schema);
    }
    return new ServiceRun(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        key_id: keyId,
        request_id: ask.requestId,
        body_hash: bodyHash,
        label: ask.label,
        instruction: ask.instruction,
        input: ask.input ?? null,
        format: ask.format,
        done_when: [...ask.doneWhen],
        must_not: [...ask.mustNot],
        output_schema: ask.schema,
        status: 'queued',
        created_at: now,
      },
      true,
    );
  }

  static restore(row: ServiceRunRow): ServiceRun {
    return new ServiceRun(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get keyId(): string {
    return this.row.key_id;
  }

  get status(): ServiceRunStatus {
    return this.row.status;
  }

  get open(): boolean {
    return ServiceRun.OPEN.includes(this.row.status);
  }

  get chatId(): string | null {
    return this.row.chat_id;
  }

  get format(): string {
    return this.row.format;
  }

  get instruction(): string {
    return this.row.instruction;
  }

  get label(): string | null {
    return this.row.label;
  }

  get input(): unknown {
    return this.row.input;
  }

  get doneWhen(): readonly string[] {
    return this.row.done_when;
  }

  get mustNot(): readonly string[] {
    return this.row.must_not;
  }

  get schema(): unknown {
    return this.row.output_schema;
  }

  /**
   * 답이 요청의 모양에 맞지 않는 곳 (검토 루프의 1단계 · 끝낼 때). text는 늘 맞고,
   * json은 JSON 하나로 읽혀야 하고 모양이 있으면 그 모양에 맞아야 한다
   */
  answerProblems(text: string): string[] {
    if (this.row.format !== 'json') return [];
    const json = JsonShape.parse(text);
    if (json === undefined) return ['답이 JSON 하나가 아니에요 (설명 없이 JSON만)'];
    return this.row.output_schema === null ? [] : JsonShape.problems(json, this.row.output_schema);
  }

  get notified(): boolean {
    return this.row.notified_at !== null;
  }

  /** 같은 requestId로 다시 보낸 요청인가: 본문이 다르면 409 */
  assertSame(bodyHash: string): void {
    if (this.row.body_hash !== bodyHash)
      throw new Conflict('같은 requestId로 다른 요청을 보냈어요').because('request_reused');
  }

  /** 하루를 기다렸는가 (큐에서만) */
  overdue(now: Date): boolean {
    return (
      this.row.status === 'queued' &&
      now.getTime() - this.row.created_at.getTime() > ServiceRun.WAIT_MS
    );
  }

  /** 큐 → 도는 중: 이 요청의 대화를 열었다 */
  start(chatId: string, now: Date): void {
    this.move(['queued'], 'running');
    this.put('chat_id', chatId);
    this.put('started_at', now);
  }

  /**
   * 끝난 답: 글과 (json이면) 읽은 값. 모양이 맞지 않으면 실패(그래도 글은 싣는다).
   * unmet: 검토 루프를 통과하지 못한 까닭 (없으면 null): 답은 싣고 실패로 끝낸다
   */
  finish(text: string, unmet: string | null, cost: number, now: Date): void {
    this.put('result_text', text);
    const problems = this.answerProblems(text);
    if (problems.length > 0) {
      this.fail(`답이 모양에 맞지 않아요: ${problems.slice(0, 3).join(' / ')}`, cost, now);
      return;
    }
    if (this.row.format === 'json') this.put('result_json', JsonShape.parse(text));
    if (unmet !== null) this.fail(unmet, cost, now);
    else this.close('done', null, cost, now);
  }

  fail(reason: string, cost: number | null, now: Date): void {
    this.close('failed', reason, cost, now);
  }

  /** 바깥 서비스나 관리자가 거둔다 (키를 끊을 때도) */
  cancel(now: Date): void {
    this.close('cancelled', null, null, now);
  }

  expire(now: Date): void {
    if (this.row.status !== 'queued') throw new Conflict('기다리는 요청만 지나요');
    this.close('expired', '하루 동안 차례가 오지 않았어요', null, now);
  }

  /** 웹훅을 보냈다 (한 번만 적는다) */
  noteNotified(now: Date): void {
    if (this.row.notified_at === null) this.put('notified_at', now);
  }

  view(position: number | null = null): ServiceRunView {
    return new ServiceRunView(this.row, position);
  }

  private close(status: ServiceRunStatus, error: string | null, cost: number | null, now: Date) {
    this.move(ServiceRun.OPEN, status);
    this.put('error', error === null ? null : error.slice(0, ServiceRun.ERROR_MAX));
    if (cost !== null) this.put('cost_micros', cost);
    this.put('finished_at', now);
    this.record(
      new DomainEvent(ServiceRun.FINISHED, 1, this.row.space_id, {
        runId: this.id,
        keyId: this.row.key_id,
        status,
      }),
    );
  }

  private move(from: readonly ServiceRunStatus[], to: ServiceRunStatus): void {
    if (!from.includes(this.row.status))
      throw new Conflict(`이미 ${this.row.status} 상태인 요청이에요`).because('run_state');
    this.put('status', to);
  }
}
