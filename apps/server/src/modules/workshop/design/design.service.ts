import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentLogins,
  BaseService,
  Conflict,
  Database,
  ExternalFailure,
  type McpRemoteResult,
} from '../../platform';
import { ModaBrowserGateway } from '../penpot/moda-browser.gateway';
import { PenpotGateway } from '../penpot/penpot.gateway';
import { PenpotQuery } from '../penpot/penpot.query';
import { PenpotMcpGateway } from '../penpot/penpot-mcp.gateway';
import { ReviewQuery } from '../review/review.query';
import type { DesignApiInput, DesignCodeInput, DesignLookInput } from './design.input';
import { DesignQuery, type DesignTarget } from './design.query';
import { DesignFileRepository, DesignRunRepository } from './design.repository';
import { DesignAnswerView } from './design.view';
import { DesignFile } from './design-file';
import { DesignRun } from './design-run';

// AI의 Penpot 디자인 (docs/작업장.md 14.7, W3f-1). 에이전트 · 회원의 AI는 Moida의 room_design_* 도구만 부르고,
// 서버가 Moda 에이전트의 MCP 키로 Penpot MCP를 부른다. 그리는 곳은 사본 파일 "<이름> · AI 제안"뿐이다 (원본은 W-D8로 사람이).
// Penpot MCP는 서버 브라우저의 Moda 탭이 그 파일을 열고 있어야 그려서, 탭 하나를 줄 세워 쓴다 (한 프로세스 안, 60초 넘게 기다리면 409).
// Penpot · 브라우저 호출은 트랜잭션 밖이고, 실행 기록만 짧은 트랜잭션으로 남긴다
@Injectable()
export class DesignService extends BaseService {
  /** 탭을 기다리는 가장 긴 시간 */
  private static readonly WAIT_MS = 60_000;
  /** 파일을 새로 열고 플러그인이 붙기를 기다리는 시간 */
  private static readonly READY_MS = 30_000;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    db: Database,
    private readonly query: DesignQuery,
    private readonly penpotQuery: PenpotQuery,
    private readonly reviews: ReviewQuery,
    private readonly penpot: PenpotGateway,
    private readonly mcp: PenpotMcpGateway,
    private readonly browser: ModaBrowserGateway,
    private readonly logins: AgentLogins,
  ) {
    super(db);
  }

  /** room_design: 사본을 열고 그 파일의 개요 */
  async look(actor: Actor, req: DesignLookInput): Promise<DesignAnswerView> {
    const target = await this.query.target(actor, req.itemId);
    const [aiFileId, out] = await this.onCopy(actor, target, 'high_level_overview', {});
    return new DesignAnswerView({
      itemId: target.item.id,
      aiFileId,
      aiFileUrl: this.penpot.workspaceUrl(String(target.seat.room.penpot_team_id), aiFileId),
      ok: !out.isError,
      overview: out.text.slice(0, 20_000),
    });
  }

  /** room_design_shot: 사본의 도형 하나를 PNG로 (남기지 않는다) */
  async shot(actor: Actor, req: DesignLookInput): Promise<DesignAnswerView> {
    const target = await this.query.target(actor, req.itemId);
    const shapeId = req.shapeId ?? 'page';
    const [, out] = await this.onCopy(actor, target, 'export_shape', { shapeId, format: 'png' });
    return new DesignAnswerView(
      { ok: !out.isError && out.images.length > 0, result: out.text.slice(0, 2000) },
      out.images.slice(0, 1),
    );
  }

  /** room_design_code: 사본에서 플러그인 코드를 돌리고 남긴다. Penpot의 실패는 { ok: false, result }로 */
  async code(actor: Actor, req: DesignCodeInput): Promise<DesignAnswerView> {
    const target = await this.query.target(actor, req.itemId);
    // 검토 에이전트의 교정 (W3e-2): 그 일의 열린 검토여야
    if (req.reviewId !== null) await this.reviews.openFor(actor, req.reviewId, target.seat.room.id);
    const started = Date.now();
    let aiFileId = target.aiFileId;
    let out: McpRemoteResult;
    try {
      [aiFileId, out] = await this.onCopy(actor, target, 'execute_code', { code: req.code });
    } catch (e) {
      if (!(e instanceof ExternalFailure) || aiFileId === null) throw e;
      out = { isError: true, text: e.message, images: [] };
    }
    const ms = Date.now() - started;
    const fileId = aiFileId;
    await this.transaction((tx) =>
      new DesignRunRepository(tx).save(
        DesignRun.record(
          {
            spaceId: target.seat.room.space_id,
            roomId: target.seat.room.id,
            itemId: target.item.id,
            aiFileId: fileId,
          },
          {
            kind: target.seat.by[0] === 'member' ? 'member' : 'agent',
            id: target.seat.by[1],
            taskId: actor.runTask(),
          },
          { code: req.code, note: req.note, reviewId: req.reviewId },
          { ok: !out.isError, result: out.text, ms },
          new Date(),
        ),
      ),
    );
    return new DesignAnswerView(
      { ok: !out.isError, result: out.text.slice(0, 20_000), ms },
      out.images.slice(0, 1),
    );
  }

  /** room_design_api: Penpot 플러그인 API의 설명 (파일을 열지 않는다) */
  async api(actor: Actor, req: DesignApiInput): Promise<DesignAnswerView> {
    const spaceId = await this.query.workSpace(actor);
    const keys = await this.penpotQuery.moda(actor, spaceId);
    const out = await this.mcp.tool(keys.mcpKey, 'penpot_api_info', {
      type: req.type,
      ...(req.member ? { member: req.member } : {}),
    });
    return new DesignAnswerView({ ok: !out.isError, result: out.text.slice(0, 20_000) });
  }

  /** 사본을 (없으면 만들어) Moda 탭에 열고 Penpot MCP 도구 하나 → [사본 id, 답] */
  private async onCopy(
    actor: Actor,
    target: DesignTarget,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<[string, McpRemoteResult]> {
    const room = target.seat.room;
    const keys = await this.penpotQuery.moda(actor, room.space_id);
    const aiFileId = target.aiFileId ?? (await this.copy(keys.owner, target));
    const origin = this.penpot.workspaceUrl(String(room.penpot_team_id), aiFileId);
    return this.exclusive(async () => {
      const opened = await this.browser.openDesign(new URL(origin).origin, origin, (url) => {
        const ticketed = new URL(url);
        ticketed.searchParams.set('agent_ticket', this.logins.issue(room.space_id, new Date()));
        return ticketed.toString();
      });
      if (opened) await this.ready(keys.mcpKey);
      return [aiFileId, await this.mcp.tool(keys.mcpKey, tool, args)];
    });
  }

  /** 사본 만들기 (관리자 토큰으로 같은 프로젝트에). 그사이 다른 쪽이 만들었으면 그것을 쓴다 */
  private async copy(ownerToken: string, target: DesignTarget): Promise<string> {
    const made = await this.penpot.duplicate(
      ownerToken,
      String(target.item.penpot_file_id),
      DesignFile.nameOf(target.item.title),
    );
    return this.transaction(async (tx) => {
      const repo = new DesignFileRepository(tx);
      const found = await repo.ofItem(target.item.id, true);
      if (found) return found.aiFileId;
      const room = target.seat.room;
      await repo.save(
        DesignFile.open(
          { spaceId: room.space_id, roomId: room.id, itemId: target.item.id },
          made,
          new Date(),
        ),
      );
      return made;
    });
  }

  /** 파일을 새로 열면 플러그인이 붙을 때까지 개요를 물어본다 */
  private async ready(mcpKey: string): Promise<void> {
    const until = Date.now() + DesignService.READY_MS;
    while (Date.now() < until) {
      const out = await this.mcp.tool(mcpKey, 'high_level_overview', {}).catch(() => null);
      if (out && !out.isError) return;
      await new Promise((done) => setTimeout(done, 2_000));
    }
    throw new ExternalFailure(
      'Penpot MCP 플러그인이 붙지 않았어요 (서버 브라우저의 Moda 탭)',
    ).because('design_tab');
  }

  /** Moda 탭은 하나라 줄을 세운다. 60초 넘게 기다리면 409 design_busy */
  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const before = this.queue;
    let release = () => {};
    const mine = new Promise<void>((done) => {
      release = done;
    });
    this.queue = before.then(() => mine);
    let clock: NodeJS.Timeout | undefined;
    const timer = new Promise<false>((done) => {
      clock = setTimeout(() => done(false), DesignService.WAIT_MS);
    });
    const got = await Promise.race([before.then(() => true as const), timer]);
    clearTimeout(clock);
    if (!got) {
      void before.then(release);
      throw new Conflict('다른 디자인 일이 Penpot을 쓰고 있어요. 잠시 뒤 다시 해 주세요').because(
        'design_busy',
      );
    }
    try {
      return await work();
    } finally {
      release();
    }
  }
}
