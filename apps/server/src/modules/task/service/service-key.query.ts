import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Database,
  HostGate,
  NotFound,
  SecretBox,
  type ServiceKeyProof,
  type ServiceKeySeat,
  type Sql,
} from '../../platform';
import type { ServiceKeyRow, ServiceRunRow } from '../task.tables';
import { ServiceKeyListView, ServiceKeySecretsView, ServiceKeyView } from './service-key.view';
import { ServiceQueue } from './service-queue';
import { ServiceRunListView, ServiceRunView } from './service-run.view';
import { ServiceSecret } from './service-secret.policy';
import type { ServiceWebhookOrder } from './service-webhook.gateway';

// 바깥 연결 키 읽기 (docs/바깥연결.md, 2026-12-07): 관리자의 목록 · 최근 요청, account ActorGuard의 키 확인(open)
@Injectable()
export class ServiceKeyQuery extends BaseQuery {
  /** 마지막 사용은 이만큼 지났을 때만 다시 적는다 */
  private static readonly SEEN_MS = 5 * 60_000;
  /** 바깥 서비스가 부를 주소 (사이트 주소 뒤에) */
  static readonly ENDPOINT = '/api/ext/v1/runs';

  constructor(
    db: Database,
    private readonly gate: HostGate,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  /** 프로젝트의 살아 있는 키와 큐 · 이번 달 쓴 돈 (관리자) */
  async list(actor: Actor, projectId: string): Promise<ServiceKeyListView> {
    actor.assertOwner();
    const space = actor.requireSpace();
    const rows = await this.sql<ServiceKeyRow[]>`
      SELECT * FROM task.service_keys
      WHERE space_id = ${space} AND project_id = ${projectId} AND revoked_at IS NULL
      ORDER BY created_at`;
    const month = ServiceQueue.monthOf(new Date());
    const queue = new ServiceQueue(this.sql);
    const items = [];
    for (const row of rows) {
      const [load] = await this.sql<{ running: number; waiting: number; oldest: Date | null }[]>`
        SELECT count(*) FILTER (WHERE status = 'running')::int AS running,
          count(*) FILTER (WHERE status = 'queued')::int AS waiting,
          min(created_at) FILTER (WHERE status = 'queued') AS oldest
        FROM task.service_runs WHERE key_id = ${row.id} AND status IN ('queued', 'running')`;
      items.push({
        key: new ServiceKeyView(row),
        load: {
          running: Number(load?.running ?? 0),
          waiting: Number(load?.waiting ?? 0),
          oldestWaitAt: load?.oldest ?? null,
          spentMicros: await queue.spent(space, row.id, month),
        },
      });
    }
    return new ServiceKeyListView(items, await this.endpoint());
  }

  /** 키의 최근 요청 50개 (관리자, 끊은 키도) */
  async runs(actor: Actor, keyId: string): Promise<ServiceRunListView> {
    actor.assertOwner();
    const key = await this.keyOf(actor.requireSpace(), keyId);
    const rows = await this.sql<(ServiceRunRow & { position: number | null })[]>`
      SELECT r.*, q.position FROM task.service_runs r
        LEFT JOIN (
          SELECT id, row_number() OVER (ORDER BY created_at, id)::int AS position
          FROM task.service_runs WHERE key_id = ${key.id} AND status = 'queued'
        ) q ON q.id = r.id
      WHERE r.key_id = ${key.id} ORDER BY r.created_at DESC LIMIT 50`;
    return new ServiceRunListView(rows.map((r) => new ServiceRunView(r, r.position)));
  }

  /** 요청 · 웹훅 서명 비밀을 다시 본다 (관리자) */
  async secrets(actor: Actor, keyId: string): Promise<ServiceKeySecretsView> {
    actor.assertOwner();
    const key = await this.keyOf(actor.requireSpace(), keyId);
    const webhook = key.webhook_url === null ? null : ServiceSecret.webhookOf(this.box, key.id);
    return new ServiceKeySecretsView(ServiceSecret.requestOf(this.box, key.id), webhook);
  }

  /** 끝난 요청의 웹훅 (시스템): 키에 주소가 있고 아직 보내지 않았을 때. 본문은 GET과 같은 요청 모양 */
  async webhook(actor: Actor, spaceId: string, runId: string): Promise<ServiceWebhookOrder | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<(ServiceRunRow & { webhook_url: string | null })[]>`
      SELECT r.*, k.webhook_url FROM task.service_runs r
        JOIN task.service_keys k ON k.id = r.key_id
      WHERE r.space_id = ${spaceId} AND r.id = ${runId}`;
    if (!row || row.webhook_url === null || row.notified_at !== null) return null;
    if (row.status === 'queued' || row.status === 'running') return null;
    const body = JSON.stringify({ type: 'run.finished', run: new ServiceRunView(row, null) });
    const secret = ServiceSecret.webhookOf(this.box, row.key_id);
    return { url: row.webhook_url, secret, body };
  }

  /** 바깥 서비스가 부를 주소. 사이트 주소를 정하기 전이면 null */
  async endpoint(): Promise<string | null> {
    const origin = await this.gate.siteOrigin();
    return origin === null ? null : `${origin}${ServiceKeyQuery.ENDPOINT}`;
  }

  /**
   * 키의 자리 (account ActorGuard가 /api/ext/에서 platform ServiceKeys로 묻는다): 끊지 않은 키일 때.
   * 프로젝트를 보관했으면 null (보관한 프로젝트에는 맡기지 않는다)
   */
  async open(token: string, proof: ServiceKeyProof, now: Date): Promise<ServiceKeySeat | null> {
    const [row] = await this.sql<(ServiceKeyRow & { archived: boolean })[]>`
      SELECT k.*, (p.archived_at IS NOT NULL) AS archived FROM task.service_keys k
        JOIN task.projects p ON p.id = k.project_id
      WHERE k.token_hash = ${ServiceSecret.hashOf(token)} AND k.revoked_at IS NULL`;
    if (!row || row.archived) return null;
    ServiceSecret.assertRequest(ServiceSecret.requestOf(this.box, row.id), proof, now);
    if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > ServiceKeyQuery.SEEN_MS)
      await ServiceKeyQuery.seen(this.sql, row.id, now);
    return { spaceId: row.space_id, keyId: row.id, projectId: row.project_id };
  }

  private async keyOf(space: string, keyId: string): Promise<ServiceKeyRow> {
    const [row] = await this.sql<ServiceKeyRow[]>`
      SELECT * FROM task.service_keys WHERE space_id = ${space} AND id = ${keyId}`;
    if (!row) throw new NotFound('없는 바깥 연결 키예요');
    return row;
  }

  /** 마지막 사용 (version은 올리지 않는다: 쓰는 동안 고치기가 막히지 않게) */
  private static async seen(sql: Sql, id: string, now: Date): Promise<void> {
    await sql`UPDATE task.service_keys SET last_used_at = ${now} WHERE id = ${id}`;
  }
}
