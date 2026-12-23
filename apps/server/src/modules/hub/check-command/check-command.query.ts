import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, HubFolders } from '../../platform';
import { HubQuery } from '../computer/hub.query';
import { checkCommands } from '../hub.schema';
import type { CheckCommandRow } from '../hub.tables';
import { CheckCommand } from './check-command';
import type { CheckCommandInput } from './check-command.input';
import { CheckCommandView } from './check-command.view';

@Injectable()
export class CheckCommandQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
  ) {
    super(db);
  }

  async get(
    actor: Actor,
    req: Pick<CheckCommandInput, 'hubId' | 'dir'>,
  ): Promise<CheckCommandView> {
    actor.assertOwner();
    const source = HubFolders.normalize(req.dir);
    const { grants } = await this.hubs.gateOf(actor, req.hubId);
    const where = { space_id: actor.requireSpace(), hub_id: req.hubId, source };
    const row = await this.row(checkCommands, where);
    return new CheckCommandView(source, row, CheckCommand.granted(grants, source));
  }

  /** 그 세션의 사본이 온 폴더에 정한 명령. 없으면 null (테스트를 돌릴 때) */
  async ofCopy(spaceId: string, workspaceId: string): Promise<CheckCommandRow | null> {
    const [row] = await this.sql<CheckCommandRow[]>`
      SELECT c.* FROM hub.check_commands c JOIN hub.workspaces w
        ON w.space_id = c.space_id AND w.hub_id = c.hub_id AND w.source = c.source
      WHERE c.space_id = ${spaceId} AND w.id = ${workspaceId}`;
    return row ?? null;
  }
}
