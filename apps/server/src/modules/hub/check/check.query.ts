import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Conflict,
  Database,
  type HubCheck,
  HubFolders,
  NotFound,
  RuleViolation,
} from '../../platform';
import { CheckCommand } from '../check-command/check-command';
import { CheckCommandQuery } from '../check-command/check-command.query';
import { HubQuery } from '../computer/hub.query';
import type { CheckRow } from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import { WorkspaceQuery } from '../workspace/workspace.query';
import { Check } from './check';
import { CheckView } from './check.view';

// 후보의 테스트 읽기 (O4c, docs/허브.md 5u). 그 컴퓨터의 주인만, 돌리기는 관리자만
@Injectable()
export class CheckQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly copies: WorkspaceQuery,
    private readonly commands: CheckCommandQuery,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  async one(actor: Actor, workspaceId: string): Promise<CheckView> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const [copy] = await this.sql<{ hub_id: string }[]>`
      SELECT hub_id FROM hub.workspaces WHERE space_id = ${spaceId} AND id = ${workspaceId}`;
    if (!copy) throw new NotFound('사본을 찾을 수 없어요');
    await this.hubs.gateOf(actor, copy.hub_id);
    return this.view(spaceId, workspaceId);
  }

  /** 앱의 비교 탭에 싣는 것 (platform HubFolders.checkOf). 볼 수 있는 대화인지는 부르는 쪽이 본다 */
  async lastOf(spaceId: string, workspaceId: string): Promise<HubCheck | null> {
    const { last, baseline, stale } = (await this.view(spaceId, workspaceId)).toJSON();
    if (last === null) return null;
    const { state, ms, error, testFiles } = last;
    return { state, ms, error, testFiles, baseline: baseline?.state ?? null, stale };
  }

  private async view(spaceId: string, workspaceId: string): Promise<CheckView> {
    const [last] = await this.sql<CheckRow[]>`
      SELECT * FROM hub.checks WHERE space_id = ${spaceId} AND workspace_id = ${workspaceId}
      ORDER BY id DESC LIMIT 1`;
    const done = last && ['passed', 'failed'].includes(last.state);
    const live = await this.copies.standing(spaceId, workspaceId, Boolean(done));
    if (!last) return new CheckView(null, null, null);
    const [baseline] = await this.sql<CheckRow[]>`
      SELECT * FROM hub.checks WHERE batch_id = ${last.batch_id} AND baseline`;
    const stale = live?.head ? live.head !== last.commit || live.changed > 0 : null;
    return new CheckView(last, baseline ?? null, stale);
  }

  /** 세션의 사본에서 갈라진 후보들의 테스트를 돌릴 수 있는가 (platform HubFolders, 다시 돌리기 전에) */
  async assertReady(actor: Actor, parentId: string): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [copy] = await this.sql<{ hub_id: string; source: string }[]>`
      SELECT hub_id, source FROM hub.workspaces WHERE space_id = ${spaceId} AND id = ${parentId}`;
    if (!copy) throw new NotFound('사본을 찾을 수 없어요');
    const command = await this.commands.ofCopy(spaceId, parentId);
    if (!command?.test)
      throw new RuleViolation('테스트 명령을 먼저 정해 주세요').because('check_unset');
    const { grants } = await this.hubs.gateOf(actor, copy.hub_id);
    CheckCommand.assertGranted(grants, copy.source);
    if (!this.links.checks(copy.hub_id))
      throw new Conflict('연결되지 않았거나 오래된 버전의 Moida 앱이에요').because('offline');
  }

  /** 지금 테스트가 도는 폴더와 겹치면 409 checking (사람의 저장 · 되돌리기 · 커밋 · 올리기 앞) */
  async assertQuiet(actor: Actor, hubId: string, rawDir: string): Promise<void> {
    const dir = HubFolders.normalize(rawDir);
    const rows = await this.sql<{ path: string | null }[]>`
      SELECT w.path FROM hub.checks c JOIN hub.workspaces w ON w.id = c.workspace_id
      WHERE c.space_id = ${actor.requireSpace()} AND c.hub_id = ${hubId}
        AND c.state = ANY(${Check.OPEN.filter((s) => s !== 'waiting')})`;
    const same = rows.some(
      ({ path }) => path !== null && (HubFolders.covers(path, dir) || HubFolders.covers(dir, path)),
    );
    if (same)
      throw new Conflict('이 폴더에서 테스트를 돌리는 중이에요. 끝난 뒤에 해 주세요').because(
        'checking',
      );
  }
}
