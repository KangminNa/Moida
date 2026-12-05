import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseService,
  Database,
  Idempotency,
  NotFound,
  type VersionInput,
} from '../../platform';
import { ProjectQuery } from '../../task';
import { RoomQuery } from '../room/room.query';
import { Template } from './template';
import type {
  RoomTemplatesInput,
  TemplateArchiveInput,
  TemplateCreateInput,
  TemplateProposeInput,
  TemplateVersionInput,
} from './template.input';
import { TemplateQuery } from './template.query';
import { TemplateProposalRepository, TemplateRepository } from './template.repository';
import {
  type RoomTemplatesView,
  type TemplateDetailView,
  TemplateProposeView,
} from './template.view';
import { TemplateProposal } from './template-proposal';
import { TemplateRules } from './template-rules.policy';

// 템플릿 쓰기 (작업장 W4a, docs/작업장.md 15.1): 관리자가 만들고 · 새 버전 · 보관 · 작업에 고르기 · 제안 정하기.
// 회고 에이전트(MCP template_propose)는 제안만 낸다. 글의 새 판이 저장되면 서버가 규칙을 검사해 남긴다 (저장은 막지 않는다)
@Injectable()
export class TemplateService extends BaseService {
  private static readonly CREATE = 'template_create';
  private static readonly PROPOSE = 'template_propose';

  constructor(
    db: Database,
    private readonly query: TemplateQuery,
    private readonly rooms: RoomQuery,
    private readonly projects: ProjectQuery,
  ) {
    super(db);
  }

  /** 새 템플릿과 첫 버전. 같은 requestId는 처음 템플릿 */
  async create(actor: Actor, req: TemplateCreateInput): Promise<TemplateDetailView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    if (req.projectId !== null) await this.projects.assertLive(actor, req.projectId);
    const id = await this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, TemplateService.CREATE);
      const before = await once.previous();
      if (before) return String(before.templateId);
      const now = new Date();
      const template = Template.open(
        { spaceId, kind: req.kind, projectId: req.projectId },
        req.name,
        now,
      );
      template.addVersion(0, req.content, ['owner', null], '', now);
      await new TemplateRepository(tx).save(template);
      await once.remember({ templateId: template.id });
      return template.id;
    });
    return this.query.one(actor, id);
  }

  /** 새 버전. 본 버전(baseN)이 지금 마지막이 아니면 409 template_moved */
  async addVersion(actor: Actor, req: TemplateVersionInput): Promise<TemplateDetailView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const repo = new TemplateRepository(tx);
      const template = await repo.lock(spaceId, req.id);
      template.addVersion(req.baseN, req.content, ['owner', null], req.note, new Date());
      await repo.save(template);
    });
    return this.query.one(actor, req.id);
  }

  async archive(actor: Actor, req: TemplateArchiveInput): Promise<TemplateDetailView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const repo = new TemplateRepository(tx);
      const template = await repo.lock(spaceId, req.id);
      template.assertVersion(req.version);
      template.archive(req.archived, new Date());
      await repo.save(template);
    });
    return this.query.one(actor, req.id);
  }

  /** 작업이 쓸 템플릿을 통째로 정한다 (세 개까지). 보관한 작업은 422 */
  async pick(actor: Actor, req: RoomTemplatesInput): Promise<RoomTemplatesView> {
    actor.assertOwner();
    const seat = await this.rooms.seat(actor, req.roomId, true);
    await this.transaction(async (tx) => {
      const repo = new TemplateRepository(tx);
      for (const id of req.templateIds)
        (await repo.load(seat.room.space_id, id)).assertUsableIn(seat.room.project_id);
      await repo.pick(seat.room.space_id, seat.room.id, req.templateIds);
    });
    return this.query.forRoom(actor, req.roomId);
  }

  /**
   * 회고의 제안 (MCP template_propose): 그 일의 작업이 고른 템플릿에, 작업 × 템플릿마다 하나.
   * 보관한 작업도 된다 (회고는 보관할 때 열린다). 같은 request_id는 처음 결과
   */
  async propose(actor: Actor, req: TemplateProposeInput): Promise<TemplateProposeView> {
    actor.assertCan(Actor.AGENT);
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), false);
    const spaceId = seat.room.space_id;
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, TemplateService.PROPOSE);
      const before = await once.previous();
      if (before) return new TemplateProposeView(String(before.proposalId));
      const templates = new TemplateRepository(tx);
      const repo = new TemplateProposalRepository(tx);
      if (!(await templates.picked(seat.room.id, req.templateId)))
        throw new NotFound('이 작업이 고른 템플릿이 아니에요');
      const proposal = TemplateProposal.open(
        { spaceId, templateId: req.templateId, roomId: seat.room.id, taskId: actor.runTask() },
        req.baseN,
        { guide: req.guide, rules: req.rules, reason: req.reason },
        new Date(),
      );
      proposal.assertFirst(await repo.has(seat.room.id, req.templateId));
      await repo.save(proposal);
      await once.remember({ proposalId: proposal.id });
      return new TemplateProposeView(proposal.id);
    });
  }

  /**
   * 제안 정하기 (관리자). 받으면 그 내용이 템플릿의 새 버전이 된다 (카드 · 화면의 html · css · 크기는 마지막 버전 그대로).
   * 제안 뒤 템플릿이 바뀌었으면 409 template_moved: 제안은 그대로 두고 버린다를 고르거나 직접 고친다
   */
  async decide(actor: Actor, req: VersionInput, accept: boolean): Promise<TemplateDetailView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const templateId = await this.transaction(async (tx) => {
      const proposals = new TemplateProposalRepository(tx);
      const proposal = await proposals.lock(spaceId, req.id);
      proposal.assertVersion(req.version);
      const now = new Date();
      if (accept) {
        const repo = new TemplateRepository(tx);
        const template = await repo.lock(spaceId, proposal.templateId);
        const last = await repo.latest(template.id);
        template.addVersion(
          proposal.baseN,
          {
            guide: proposal.guide,
            rules: proposal.rules,
            html: last?.html ?? null,
            css: last?.css ?? null,
            width: last?.width ?? null,
            height: last?.height ?? null,
          },
          ['agent', proposal.id],
          '회고 제안',
          now,
        );
        await repo.save(template);
      }
      proposal.decide(accept, now);
      await proposals.save(proposal);
      return proposal.templateId;
    });
    return this.query.one(actor, templateId);
  }

  /** 글의 새 판 검사 (workshop.item.versioned, 서버 자신). 작업이 고른 글 템플릿마다 한 줄. 두 번 불려도 같다 */
  check(actor: Actor, spaceId: string, itemId: string, n: number): Promise<void> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const repo = new TemplateRepository(tx);
      const version = await repo.postVersion(spaceId, itemId, n);
      if (!version) return;
      for (const t of await repo.roomPostVersions(version.room_id))
        await repo.recordCheck(
          spaceId,
          version.id,
          t.id,
          TemplateRules.restore(t.rules).check(version.body),
        );
    });
  }
}
