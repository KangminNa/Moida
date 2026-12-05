import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  BlobStore,
  Database,
  LibraryInput,
  type LibraryRow,
  NotFound,
  RuleViolation,
  SecretBox,
} from '../../platform';
import type { SubtaskOutputRow } from '../task/job.view';
import { TaskQuery } from '../task/task.query';
import { outputs } from '../task.schema';
import type { OutputRow } from '../task.tables';
import { DownloadTicket } from './download-ticket';
import type {
  BeginDownloadInput,
  ListOutputsInput,
  OutputFileInput,
  OutputReadInput,
} from './output.input';
import { OutputPolicy } from './output.policy';
import {
  DownloadTicketView,
  OutputBlobView,
  OutputPageView,
  OutputReadView,
  OutputToolPageView,
  OutputToolView,
  OutputUsageView,
  OutputView,
} from './output.view';

/**
 * 내려줄 결과물 파일 하나. 늘 내려받기(attachment)이고, 미리 보기(inline)는 열어도 되는 형식만이다.
 * 어느 쪽이든 sandbox CSP를 붙인다: 브라우저가 무엇으로 열든 우리 주소의 스크립트로 돌지 않게
 */
export class OutputFile {
  static readonly CSP = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'";
  /**
   * 격리해서 여는 HTML: AI가 만든 페이지(blog의 PageSiteAnswer.CSP)와 같다. 스크립트는 돌지만 다른 출처로 취급되어
   * 로그인 쿠키 · 서버 API에 닿지 못한다. 틀 안에 넣는 것은 이 사이트만
   */
  private static readonly VIEW_SANDBOX =
    'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads';
  static readonly VIEW_CSP = `${OutputFile.VIEW_SANDBOX}; frame-ancestors 'self'`;
  private static readonly HTML = 'text/html; charset=utf-8';

  constructor(
    private readonly name: string,
    private readonly stored: string,
    readonly size: number,
    readonly stream: Readable,
    private readonly inline: boolean,
    /** 격리해서 여는 HTML */
    private readonly isolated = false,
  ) {}

  get mime(): string {
    return this.isolated ? OutputFile.HTML : this.stored;
  }

  get csp(): string {
    return this.isolated ? OutputFile.VIEW_CSP : OutputFile.CSP;
  }

  /** 공유 링크로 열 때 (결과물 공유, 2026-11-19): 같은 격리에 어느 사이트의 틀 안에도 넣지 못하게 */
  get sharedCsp(): string {
    return `${this.isolated ? OutputFile.VIEW_SANDBOX : OutputFile.CSP}; frame-ancestors 'none'`;
  }

  /** Content-Disposition. 한글 이름은 RFC 5987(filename*)로, 옛 브라우저용 이름은 ASCII만 */
  get disposition(): string {
    const ascii = this.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return `${this.inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(this.name)}`;
  }
}

// 결과물 읽기. 모두 주인만 (write 기기도 안 된다: 작업의 산출물은 비공개 자료일 수 있다).
// 예외는 만들기 작업의 재료: 그 일의 임대를 쥔 러너가 begin_download로 받은 표로 그 파일 하나만 받는다 (결과물 2차).
@Injectable()
export class OutputQuery extends BaseQuery {
  /** 보관함의 종류 (결과물) */
  static readonly LIBRARY_KIND = 'output';
  private static readonly PAGE = 50;
  /** MCP list_outputs의 한 쪽 */
  private static readonly TOOL_PAGE = 20;
  /** get_output이 싣는 글자의 최대 (바이트). 넘으면 앞부분만 (truncated) */
  static readonly TEXT_MAX = 200 * 1024;

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly policy: OutputPolicy,
    private readonly box: SecretBox,
    private readonly tasks: TaskQuery,
  ) {
    super(db);
  }

  /** 결과물 메뉴: 최근부터 한 쪽, 쓰는 저장 공간과 함께 */
  /** 휴지통 결과물의 가장 이른 지울 때. 없으면 null (OutputPurgeJob의 다음 마감) */
  async nextPurge(actor: Actor): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<Pick<OutputRow, 'purge_after'>[]>`
      SELECT min(purge_after) AS purge_after FROM task.outputs`;
    return row?.purge_after ?? null;
  }

  async list(actor: Actor, req: ListOutputsInput): Promise<OutputPageView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    // 주인이 올린 파일은 작업 · 실행이 없다 (LEFT JOIN)
    const rows = await this.sql<
      (OutputRow & { task_title: string | null; run_seq: number | null })[]
    >`
      SELECT o.*, t.title AS task_title, r.seq AS run_seq FROM task.outputs o
      LEFT JOIN task.tasks t ON t.id = o.task_id
      LEFT JOIN task.task_runs r ON r.id = o.run_id
      WHERE o.space_id = ${spaceId}
        AND ${req.trash ? this.sql`o.deleted_at IS NOT NULL` : this.sql`o.deleted_at IS NULL`}
        ${req.kind === null ? this.sql`` : this.sql`AND o.kind = ${req.kind}`}
        ${req.taskId === null ? this.sql`` : this.sql`AND o.task_id = ${req.taskId}`}
        ${req.cursor === null ? this.sql`` : this.sql`AND o.id < ${req.cursor}`}
      ORDER BY o.id DESC
      LIMIT ${OutputQuery.PAGE + 1}`;
    const { items, next } = this.pageOf(rows, OutputQuery.PAGE, (last) => last.id);
    return new OutputPageView(
      items.map((r) => new OutputView(r, r.task_title, r.run_seq)),
      next,
      await this.usage(spaceId),
    );
  }

  /**
   * MCP list_outputs (바깥 AI 도구 · 에이전트, 권한 read_all, 2026-11-27): 휴지통 밖 결과물 최근부터.
   * 결과물은 비공개 자료라 read_all이 있어야 한다. 내려받기 · 공유 · 지우기는 콘솔에서만
   */
  async recent(actor: Actor, req: ListOutputsInput): Promise<OutputToolPageView> {
    actor.assertCan(Actor.READ_ALL);
    const rows = await this.sql<(OutputRow & { task_title: string | null })[]>`
      SELECT o.*, t.title AS task_title FROM task.outputs o
      LEFT JOIN task.tasks t ON t.id = o.task_id
      WHERE o.space_id = ${actor.requireSpace()} AND o.deleted_at IS NULL
        ${req.kind === null ? this.sql`` : this.sql`AND o.kind = ${req.kind}`}
        ${req.taskId === null ? this.sql`` : this.sql`AND o.task_id = ${req.taskId}`}
        ${req.cursor === null ? this.sql`` : this.sql`AND o.id < ${req.cursor}`}
      ORDER BY o.id DESC
      LIMIT ${OutputQuery.TOOL_PAGE + 1}`;
    const { items, next } = this.pageOf(rows, OutputQuery.TOOL_PAGE, (last) => last.id);
    return new OutputToolPageView(
      items.map((r) => new OutputToolView(r, r.task_title, OutputQuery.linkOf(r))),
      next,
    );
  }

  /** MCP get_output: 결과물 하나. 글자 형식이면 앞 TEXT_MAX 바이트까지 내용을 싣는다 */
  async read(actor: Actor, req: OutputReadInput): Promise<OutputReadView> {
    actor.assertCan(Actor.READ_ALL);
    const [row] = await this.sql<(OutputRow & { task_title: string | null })[]>`
      SELECT o.*, t.title AS task_title FROM task.outputs o
      LEFT JOIN task.tasks t ON t.id = o.task_id
      WHERE o.space_id = ${actor.requireSpace()} AND o.id = ${req.id} AND o.deleted_at IS NULL`;
    if (!row) throw new NotFound('없거나 휴지통에 있는 결과물이에요');
    const line = new OutputToolView(row, row.task_title, OutputQuery.linkOf(row));
    if (!OutputPolicy.isText(row.mime))
      return new OutputReadView(
        line,
        null,
        false,
        '글자 파일이 아니라 내용은 싣지 않아요. 콘솔에서 열어 주세요',
      );
    const head = await this.headOf(row.blob_hash);
    return new OutputReadView(line, head, row.size_bytes > OutputQuery.TEXT_MAX, null);
  }

  /** 콘솔의 결과물 화면 (보관함 · 작업으로 거른 목록) */
  private static linkOf(row: Pick<OutputRow, 'task_id'>): string {
    return row.task_id ? `/admin/library/outputs?task=${row.task_id}` : '/admin/library/outputs';
  }

  /** 파일의 앞 TEXT_MAX 바이트를 UTF-8로. 잘린 끝의 반쪽 글자는 버린다 */
  private async headOf(hash: string): Promise<string> {
    const stream = await this.blobs.open(hash);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of stream) {
        const part = Buffer.from(chunk as Uint8Array);
        chunks.push(part.subarray(0, OutputQuery.TEXT_MAX - size));
        size += Math.min(part.length, OutputQuery.TEXT_MAX - size);
        if (size >= OutputQuery.TEXT_MAX) break;
      }
    } finally {
      stream.destroy();
    }
    return new TextDecoder('utf-8').decode(Buffer.concat(chunks)).replace(/\uFFFD$/, '');
  }

  /**
   * 넘긴 id 중 사진인 결과물 (대화에 사진 넣기, 2026-11-19): 서버가 앞부분으로 알아본 그림(`OutputPolicy.PHOTO_MIMES`)이고
   * 휴지통에 없는 것. 러너가 받아 AI CLI가 직접 본다
   */
  async imageIds(actor: Actor, ids: readonly string[]): Promise<ReadonlySet<string>> {
    actor.assertOwner();
    if (ids.length === 0) return new Set();
    const rows = await this.rows(
      outputs,
      { space_id: actor.requireSpace(), id: ids, mime: OutputPolicy.PHOTO_MIMES, deleted_at: null },
      { columns: ['id'] },
    );
    return new Set(rows.map((r) => r.id));
  }

  /** 파일 하나. 휴지통에 있어도 주인은 받는다 (되살리기 전에 볼 수 있게) */
  async file(actor: Actor, req: OutputFileInput): Promise<OutputFile> {
    actor.assertOwner();
    const row = await this.row(outputs, { space_id: actor.requireSpace(), id: req.id });
    if (!row) throw new NotFound('결과물을 찾을 수 없어요');
    if (req.inline && !OutputPolicy.canInline(row.mime))
      throw new RuleViolation('미리 볼 수 없는 형식이에요. 내려받아 주세요');
    const isolated = req.view && OutputPolicy.canView(row.name);
    const inline = req.inline || isolated || (req.view && OutputPolicy.canInline(row.mime));
    const stream = await this.blobs.open(row.blob_hash);
    return new OutputFile(row.name, row.mime, row.size_bytes, stream, inline, isolated);
  }

  /** 넘긴 id 중 이 공간에 있고 휴지통에 없는 결과물 (만들기 작업을 맡길 때 재료를 확인한다) */
  /**
   * 작업마다 만든 결과물 (휴지통 것은 빼고, 만든 순서). 하위 작업이 끝나 깨어난 위 작업에게 실어 보낸다:
   * 러너는 결과물을 다 올린 뒤에 작업을 끝내서, 깨어날 때는 늘 다 있다
   */
  async madeBy(
    actor: Actor,
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly SubtaskOutputRow[]>> {
    actor.assertCan(Actor.RUN);
    const made = new Map<string, SubtaskOutputRow[]>();
    if (taskIds.length === 0) return made;
    const rows = await this.sql<SubtaskOutputRow[]>`
      SELECT id, task_id, name, kind FROM task.outputs
      WHERE task_id = ANY(${taskIds as string[]}::uuid[]) AND deleted_at IS NULL
      ORDER BY id`;
    for (const row of rows)
      made.set(String(row.task_id), [...(made.get(String(row.task_id)) ?? []), row]);
    return made;
  }

  /** 주인: 휴지통에 없는 결과물 하나의 파일 (작업장의 판으로 가져갈 때). 없으면 404 */
  async blobOf(actor: Actor, id: string): Promise<OutputBlobView> {
    actor.assertOwner();
    const row = await this.row(outputs, { id, space_id: actor.requireSpace(), deleted_at: null });
    if (!row) throw new NotFound('없거나 휴지통에 있는 결과물이에요');
    return new OutputBlobView(row);
  }

  async liveIds(actor: Actor, spaceId: string, ids: readonly string[]): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<Pick<OutputRow, 'id'>[]>`
      SELECT id FROM task.outputs
       WHERE space_id = ${spaceId} AND deleted_at IS NULL AND id = ANY(${ids as string[]}::uuid[])`;
    return rows.map((r) => r.id);
  }

  /**
   * 러너: 재료 결과물을 받을 표. 임대를 쥔 이번 실행이고 그 만들기 작업의 재료여야 한다 (TaskQuery.heldMaterial).
   * 휴지통에 갔으면 NotFound: 러너는 그 파일을 빼고 기록한 뒤 이어서 한다
   */
  async beginDownload(actor: Actor, req: BeginDownloadInput): Promise<DownloadTicketView> {
    const run = await this.tasks.heldMaterial(actor, req.taskId, req.outputId);
    const row = await this.row(outputs, {
      space_id: run.space_id,
      id: req.outputId,
      deleted_at: null,
    });
    if (!row) throw new NotFound('없거나 휴지통에 있는 결과물이에요');
    const now = new Date();
    const ticket = new DownloadTicket(run.space_id, run.task_id, run.id, row.id);
    return new DownloadTicketView(
      DownloadTicket.PATH,
      DownloadTicket.HEADER,
      ticket.seal(this.box, now),
      DownloadTicket.expiresAt(now),
      row,
    );
  }

  /**
   * 표로 재료 결과물 하나를 내준다 (GET api/outputs/download). 로그인이 아니라 표가 허락이다: 기기 토큰은 REST에서 통하지 않고,
   * 표는 begin_download가 임대를 쥔 실행에게만 그 재료 하나에 묶어 준다. 표를 받은 뒤 휴지통에 갔으면 NotFound
   */
  async download(token: string | null): Promise<OutputFile> {
    const ticket = DownloadTicket.open(this.box, token, new Date());
    const row = await this.row(outputs, {
      space_id: ticket.spaceId,
      id: ticket.outputId,
      deleted_at: null,
    });
    if (!row) throw new NotFound('없거나 휴지통에 있는 결과물이에요');
    return new OutputFile(
      row.name,
      row.mime,
      row.size_bytes,
      await this.blobs.open(row.blob_hash),
      false,
    );
  }

  /** 넘긴 해시 중 결과물이 가리키는 것 (platform의 BlobStore.sweep이 묻는다. 휴지통의 것도 쓰는 것이다) */
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql`
      SELECT DISTINCT blob_hash AS hash FROM task.outputs
       WHERE blob_hash = ANY(${hashes as string[]}::text[])`;
    return rows.map((row) => String(row.hash));
  }

  private async usage(spaceId: string): Promise<OutputUsageView> {
    const [row] = await this.sql<{ bytes: string | null }[]>`
      SELECT sum(size_bytes) AS bytes FROM task.outputs WHERE space_id = ${spaceId}`;
    return new OutputUsageView(
      Number(row?.bytes ?? 0),
      this.policy.maxBytes,
      await this.blobs.freeBytes(),
      this.policy.reserveBytes,
    );
  }

  /** 보관함의 결과물 (2차 5단계, platform LibraryQuery에 등록). 휴지통 밖, 프로젝트를 모르므로 프로젝트로 거르면 없다 */
  async library(actor: Actor, filter: LibraryInput): Promise<readonly LibraryRow[]> {
    actor.assertOwner();
    if (filter.project !== null) return [];
    const rows = await this.sql<Pick<OutputRow, 'id' | 'task_id' | 'name' | 'created_at'>[]>`
      SELECT id, task_id, name, created_at FROM task.outputs
      WHERE space_id = ${actor.requireSpace()} AND deleted_at IS NULL
        ${this.libraryWindow('created_at', 'id', 'name', filter)}
      ORDER BY created_at DESC, id DESC LIMIT ${LibraryInput.PAGE + 1}`;
    return rows.map((r) => ({
      kind: OutputQuery.LIBRARY_KIND,
      id: r.id,
      title: r.name,
      project: null,
      at: r.created_at,
      href: r.task_id ? `/admin/library/outputs?task=${r.task_id}` : '/admin/library/outputs',
      url: null,
      visibility: 'private',
    }));
  }
}
