import { Injectable } from '@nestjs/common';
import { type Actor, Database, EntityService, HubFolders, type Sql } from '../../platform';
import { HubQuery } from '../computer/hub.query';
import { CheckCommand } from './check-command';
import type { CheckCommandSaveInput } from './check-command.input';
import { CheckCommandQuery } from './check-command.query';
import { CheckCommandRepository } from './check-command.repository';
import type { CheckCommandView } from './check-command.view';

// 테스트 명령 정하기 (O4c, docs/허브.md 5u). 관리자만. MCP 도구는 없다: Moda가 돌릴 명령을 스스로 정하지 못한다
@Injectable()
export class CheckCommandService extends EntityService<CheckCommand> {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly query: CheckCommandQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): CheckCommandRepository {
    return new CheckCommandRepository(tx);
  }

  async save(actor: Actor, req: CheckCommandSaveInput): Promise<CheckCommandView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const { hubId } = req;
    const source = HubFolders.normalize(req.dir);
    const { grants } = await this.hubs.gateOf(actor, hubId);
    if (req.test.trim() !== '') CheckCommand.assertGranted(grants, source);
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const now = new Date();
      const command =
        (await store.lockSource(spaceId, hubId, source)) ??
        CheckCommand.open(spaceId, hubId, source, now);
      command.assertSeen(req.version);
      command.write(req.prepare, req.test, now);
      await store.save(command);
    });
    return this.query.get(actor, { hubId, dir: source });
  }
}
