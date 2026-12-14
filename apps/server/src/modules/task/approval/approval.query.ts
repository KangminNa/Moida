import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound, Rule, ValueList } from '../../platform';
import { approvals } from '../task.schema';
import { APPROVAL_STATUS, type ApprovalRow } from '../task.tables';
import { Approval } from './approval';
import type { ApprovalIdInput, ListApprovalsInput } from './approval.input';
import { ApprovalPageView, ApprovalView, type ApprovalWhere } from './approval.view';
import { ApprovalBrief } from './approval-brief.policy';

// 결재 읽기. 주인만 (앱 운영 팀을 부른 결재인지는 그 결재의 요청자, 스토어 2-6). 결재 화면은 target으로 대상 모듈의 API에서 실제 내용을 읽는다 (AI의 요약을 보여 주지 않는다).
@Injectable()
export class ApprovalQuery extends BaseQuery {
  private static readonly PAGE = 30;

  async list(actor: Actor, req: ListApprovalsInput): Promise<ApprovalPageView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    // 값 목록 밖의 상태에 맞는 결재는 없다 (CHECK)
    if (req.status !== null && !ValueList.has(APPROVAL_STATUS, req.status))
      return new ApprovalPageView([], null);
    const rows = await this.rows(
      approvals,
      {
        space_id: spaceId,
        // 대화의 일에서 올라온 결재는 결과 카드에서 정한다 (목록에는 카드가 보인다).
        // Moda가 승인한 것(by=moda, 2026-12-14)은 대화의 결재까지 모두: 돌려보내기(agent_decided + 수정 요청)는 빼고 승인만
        ...(req.byModa
          ? { agent_decided: true, status: Approval.APPROVED }
          : { chat_id: null, status: Rule.maybe(req.status) }),
        id: Rule.maybe(req.cursor, Rule.before),
      },
      { order: ['id desc'], limit: ApprovalQuery.PAGE + 1 },
    );
    const { items, next } = this.pageOf(rows, ApprovalQuery.PAGE, (last) => last.id);
    const where = await this.whereOf(items.map((r) => r.id));
    return new ApprovalPageView(
      items.map((r) => new ApprovalView(r, ApprovalBrief.of(r), where.get(r.id) ?? null)),
      next,
    );
  }

  /** 기한이 지난 기다리는 결재 (DecisionLapseJob). 공간 · 결재 id */
  async expired(actor: Actor, now: Date): Promise<readonly Pick<ApprovalRow, 'space_id' | 'id'>[]> {
    actor.assertOwnerOrSystem();
    return this.sql<Pick<ApprovalRow, 'space_id' | 'id'>[]>`
      SELECT space_id, id FROM task.approvals
      WHERE expires_at <= ${now} AND status = ${Approval.PENDING} AND expires_at IS NOT NULL
      ORDER BY expires_at LIMIT 50`;
  }

  /** 가장 이른 기다리는 결재의 기한. 없으면 null (결재가 생기는 신호로 다시 잰다) */
  async nextExpiry(actor: Actor): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<Pick<ApprovalRow, 'expires_at'>[]>`
      SELECT min(expires_at) AS expires_at FROM task.approvals
      WHERE status = ${Approval.PENDING} AND expires_at IS NOT NULL`;
    return row?.expires_at ?? null;
  }

  async get(actor: Actor, req: ApprovalIdInput): Promise<ApprovalView> {
    actor.assertOwner();
    const row = await this.row(approvals, { space_id: actor.requireSpace(), id: req.id });
    if (!row) throw new NotFound('승인 요청을 찾을 수 없어요');
    const where = await this.whereOf([row.id]);
    return new ApprovalView(row, ApprovalBrief.of(row), where.get(row.id) ?? null);
  }

  /**
   * 승인마다 어떤 일 중인가 (승인 카드의 네 줄, 2026-12-14): 올린 작업 · 그 맨 위 작업의 대화(대화의 결재는 그 대화,
   * 결과 카드는 대상 대화) · 대화의 프로젝트. 작업 · 대화가 없는 승인(한도 올리기 · 지도)은 빈 칸
   */
  private async whereOf(ids: readonly string[]): Promise<Map<string, ApprovalWhere>> {
    if (ids.length === 0) return new Map();
    const rows = await this.sql<(ApprovalWhere & { id: string })[]>`
      WITH RECURSIVE up AS (
        SELECT a.id AS approval_id, t.id, t.parent_id, t.payload, 0 AS step
        FROM task.approvals a JOIN task.tasks t ON t.id = a.task_id
        WHERE a.id = ANY(${ids}::uuid[])
        UNION ALL
        SELECT up.approval_id, t.id, t.parent_id, t.payload, up.step + 1
        FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      ), root AS (
        SELECT DISTINCT ON (approval_id) approval_id, payload->'chat'->>'chatId' AS chat_id
        FROM up ORDER BY approval_id, step DESC
      )
      SELECT a.id, t.title AS task, c.id AS "chatId", c.title AS chat, p.name AS project
      FROM task.approvals a
      LEFT JOIN task.tasks t ON t.id = a.task_id
      LEFT JOIN root r ON r.approval_id = a.id
      LEFT JOIN task.chats c ON c.space_id = a.space_id AND c.id::text = COALESCE(
        a.chat_id::text,
        CASE WHEN a.target_kind = ${Approval.CHAT} THEN a.target_id::text END,
        r.chat_id)
      LEFT JOIN task.projects p ON p.id = c.project_id
      WHERE a.id = ANY(${ids}::uuid[])`;
    return new Map(
      rows.map((r) => [r.id, { project: r.project, chatId: r.chatId, chat: r.chat, task: r.task }]),
    );
  }
}
