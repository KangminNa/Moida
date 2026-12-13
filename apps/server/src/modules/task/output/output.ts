import {
  BaseEntity,
  type Blob,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type { OutputNew, OutputRow } from '../task.tables';
import { OutputPolicy } from './output.policy';
import { OutputSavedView } from './output.view';
import type { UploadTicket } from './upload-ticket';

// 결과물 하나 (task.outputs, 기획서 결정 2026-11-10): AI가 만든 파일을 러너가 일이 끝난 뒤 올린 것.
// 주인이 재료로 쓰려고 올린 파일도 여기에 둔다 (2026-11-13, 작업 · 실행 없음).
// 파일 자체는 platform.blobs에 있고 값으로 가리킨다. 이 줄은 어느 작업 · 실행이 만들었는지와 이름 · 종류를 든다.
// 주인만 지우고(휴지통 30일) 되살린다. 휴지통에서 바로 지우거나 30일이 지나면 줄을 지우고,
// 아무도 쓰지 않게 된 파일은 platform의 BlobSweepJob이 지운다. Moida 안에 두는 것은 발행이 아니라 결재가 없다.
export class Output extends TableEntity<OutputRow, OutputNew> {
  static readonly TRASH_DAYS = 30;
  static readonly FILED = 'task.output.filed';
  /** 휴지통 기간이 지난 결과물을 지우는 마감 작업 (OutputPurgeJob). 지울 때(purge_after)가 바뀌면 저장이 깨운다 */
  static readonly PURGE_JOB = 'task.outputs';
  private static readonly DAY_MS = 24 * 60 * 60 * 1000;

  /** 올리기 표로 받은 파일. 종류 · 형식은 파일의 앞부분과 이름으로 정한다 */
  static receive(ticket: UploadTicket, blob: Blob, sniffed: string | null, now: Date): Output {
    OutputPolicy.assertName(ticket.name);
    return new Output(
      {
        id: BaseEntity.newId(),
        space_id: ticket.spaceId,
        task_id: ticket.taskId,
        run_id: ticket.runId,
        name: ticket.name,
        kind: OutputPolicy.kindOf(ticket.name, sniffed),
        mime: OutputPolicy.mimeOf(ticket.name, sniffed),
        size_bytes: blob.size,
        blob_hash: blob.hash,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        purge_after: null,
        shot: ticket.shot,
      },
      true,
    );
  }

  /**
   * 주인이 올린 파일 (만들기 일의 재료로 쓰려고): 작업 · 실행이 없다.
   * API 커넥터가 받은 파일(2026-11-24)은 부른 작업의 실행에 붙는다 (made, 관리자의 시험이면 없다)
   */
  static upload(
    spaceId: string,
    name: string,
    blob: Blob,
    sniffed: string | null,
    now: Date,
    made: { taskId: string; runId: string } | null = null,
  ): Output {
    OutputPolicy.assertName(name);
    return new Output(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        task_id: made?.taskId ?? null,
        run_id: made?.runId ?? null,
        name,
        kind: OutputPolicy.kindOf(name, sniffed),
        mime: OutputPolicy.mimeOf(name, sniffed),
        size_bytes: blob.size,
        blob_hash: blob.hash,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        purge_after: null,
      },
      true,
    );
  }

  /**
   * 프로젝트의 파일로 알린다 (F2, 2026-12-12): drive가 받아 그 프로젝트 폴더에 비춘다. 화면 찍기 · 휴지통은 알리지 않는다.
   * 결과물을 받을 때(대화가 프로젝트에 묶여 있으면)와 대화를 프로젝트로 열 때 부른다.
   * projectName은 보관하지 않은 프로젝트의 이름: 이벤트는 순서대로 처리된다는 보장이 없어(프로젝트를 여는 이벤트와 함께 온다)
   * drive가 프로젝트 폴더를 먼저 갖출 때 쓴다 (2026-12-13). 보관한 프로젝트면 null (폴더를 만들지 않는다)
   */
  fileTo(projectId: string, projectName: string | null): void {
    if (this.row.shot || this.row.deleted_at !== null) return;
    this.record(
      new DomainEvent(Output.FILED, 1, this.row.space_id, {
        projectId,
        projectName,
        outputId: this.id,
        taskId: this.row.task_id,
        name: this.row.name,
        kind: this.row.kind,
        mime: this.row.mime,
        sizeBytes: Number(this.row.size_bytes),
        blobHash: this.row.blob_hash,
      }),
    );
  }

  static restore(row: OutputRow): Output {
    return new Output(row);
  }

  get blobHash(): string {
    return this.row.blob_hash;
  }

  /** 같은 실행 · 같은 이름으로 다시 받은 파일이 이 줄과 같은가. 내용이 다르면 409 (응답을 잃고 다시 보낸 것이 아니다) */
  assertSameFile(blobHash: string): void {
    if (blobHash !== this.row.blob_hash)
      throw new Conflict(`이 실행이 이미 다른 내용으로 올린 이름이에요: ${this.row.name}`);
  }

  get name(): string {
    return this.row.name;
  }

  /** 결과 카드에 싣는다 (2차 2단계). 한 번 실린 결과물은 다음 카드에 다시 실리지 않는다 */
  bundleInto(cardId: string): void {
    if (this.row.card_id !== null) throw new RuleViolation('이미 카드에 실린 결과물이에요');
    this.put('card_id', cardId);
  }

  /** 휴지통으로. TRASH_DAYS 뒤 에이전트가 지운다. 이미 휴지통이면 그대로 */
  trash(now: Date): void {
    if (this.row.deleted_at !== null) return;
    this.put('deleted_at', now);
    this.put('purge_after', new Date(now.getTime() + Output.TRASH_DAYS * Output.DAY_MS));
    this.put('updated_at', now);
  }

  /** 휴지통에서 꺼낸다. 휴지통이 아니면 그대로 */
  untrash(now: Date): void {
    if (this.row.deleted_at === null) return;
    this.put('deleted_at', null);
    this.put('purge_after', null);
    this.put('updated_at', now);
  }

  /** 바로 지울 수 있는가: 휴지통에 있는 것만 (실수로 한 번에 지우지 않게) */
  assertPurgeable(): void {
    if (this.row.deleted_at === null)
      throw new RuleViolation('휴지통에 있는 결과물만 바로 지울 수 있어요');
  }

  view(): OutputSavedView {
    return new OutputSavedView(this.row);
  }
}
