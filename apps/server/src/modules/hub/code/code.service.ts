import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database } from '../../platform';
import type { CodeDiscardInput, CodeSaveInput } from './code.input';
import { CodeQuery } from './code.query';
import {
  type CodeChangesView,
  CodeFileView,
  type CodeShip,
  CodeShipView,
  type CodeSide,
} from './code.view';
import { CodeLink } from './code-link';
import type { CodeCommitInput, CodeShipInput } from './code-ship.input';

// 코드 화면 쓰기 (O3 2026-12-22, docs/허브.md 5o): 사람이 누른 저장 · 되돌리기 · 커밋 · 올리기를 그 컴퓨터의 앱이 한다. 그 컴퓨터의 주인만.
// 저장은 Moda가 일하는 중에도 되고(그사이 바뀐 파일이면 409 file_changed), 나머지는 Moda가 쉴 때만
@Injectable()
export class CodeService extends BaseService {
  constructor(
    db: Database,
    private readonly link: CodeLink,
    private readonly query: CodeQuery,
  ) {
    super(db);
  }

  async save(actor: Actor, req: CodeSaveInput): Promise<CodeFileView> {
    actor.assertPerson();
    const { hubId, dir, path, sha, text } = req;
    await this.link.assertQuiet(actor, hubId, dir);
    const ask = { op: 'save', path, sha, text } as const;
    const { file } = await this.link.ask<{ file: CodeSide }>(actor, hubId, dir, ask);
    return new CodeFileView(path, file);
  }

  /** 고른 파일을 마지막 커밋으로. 지금 내용은 앱이 먼저 그 컴퓨터에 남긴다 (7일). 남은 바뀐 것을 돌려준다 */
  async discard(actor: Actor, req: CodeDiscardInput): Promise<CodeChangesView> {
    actor.assertPerson();
    const { hubId, dir, paths } = req;
    await this.link.assertIdle(actor, hubId, dir);
    await this.link.ask<{ done: boolean }>(actor, hubId, dir, { op: 'discard', paths });
    return this.query.changes(actor, { hubId, dir, since: null });
  }

  /** 고른 파일의 지금 내용을 커밋 하나로 (O3b) */
  async commit(actor: Actor, req: CodeCommitInput): Promise<CodeShipView> {
    actor.assertPerson();
    const { hubId, dir, paths, message } = req;
    await this.link.assertIdle(actor, hubId, dir);
    const ask = { op: 'commit', paths, text: message } as const;
    const { ship } = await this.link.ask<{ ship: CodeShip }>(actor, hubId, dir, ask);
    return new CodeShipView(ship);
  }

  /** 지금 브랜치를 원격의 같은 이름으로 (O3b). 오래 걸리면 앱은 이어서 올리고, 다시 눌러도 하던 것을 기다린다 */
  async push(actor: Actor, req: CodeShipInput): Promise<CodeShipView> {
    actor.assertPerson();
    const { hubId, dir } = req;
    await this.link.assertIdle(actor, hubId, dir);
    const late = '올리는 데 오래 걸려요. 잠시 뒤에 다시 확인해 주세요';
    const { ship } = await this.link.ask<{ ship: CodeShip }>(
      actor,
      hubId,
      dir,
      { op: 'push' },
      late,
    );
    return new CodeShipView(ship);
  }
}
