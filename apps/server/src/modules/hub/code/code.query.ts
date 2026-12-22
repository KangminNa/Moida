import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import type { CodeChangesInput, CodeFileInput, CodeTreeInput } from './code.input';
import {
  type CodeChanges,
  CodeChangesView,
  CodeFileView,
  type CodePair,
  CodePairView,
  type CodeShip,
  CodeShipView,
  type CodeSide,
  type CodeTree,
  CodeTreeView,
} from './code.view';
import { CodeLink } from './code-link';
import type { CodeShipInput } from './code-ship.input';

// 코드 화면 읽기 (O3 2026-12-22, docs/허브.md 5o). 볼 때마다 그 컴퓨터의 앱이 읽고 서버에는 남기지 않는다. 관리자만
@Injectable()
export class CodeQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly link: CodeLink,
  ) {
    super(db);
  }

  async changes(
    actor: Actor,
    req: Pick<CodeChangesInput, 'hubId' | 'dir' | 'since'>,
  ): Promise<CodeChangesView> {
    const { hubId, dir, since } = req;
    const found = await this.link.ask<CodeChanges>(actor, hubId, dir, { op: 'changes', since });
    return new CodeChangesView(found, await this.link.working(actor, hubId, dir));
  }

  async pair(actor: Actor, req: CodeFileInput): Promise<CodePairView> {
    const { hubId, dir, path, since } = req;
    const ask = { op: 'pair', path, since } as const;
    return new CodePairView(path, await this.link.ask<CodePair>(actor, hubId, dir, ask));
  }

  async tree(actor: Actor, req: CodeTreeInput): Promise<CodeTreeView> {
    const { hubId, dir, path, find } = req;
    const ask = { op: 'tree', path, find } as const;
    return new CodeTreeView(await this.link.ask<CodeTree>(actor, hubId, dir, ask));
  }

  async file(actor: Actor, req: CodeFileInput): Promise<CodeFileView> {
    const { hubId, dir, path } = req;
    const { file } = await this.link.ask<{ file: CodeSide }>(actor, hubId, dir, {
      op: 'read',
      path,
    });
    return new CodeFileView(path, file);
  }

  /** 브랜치 · 올리지 않은 커밋 · 원격 (O3b) */
  async ship(actor: Actor, req: CodeShipInput): Promise<CodeShipView> {
    const { hubId, dir } = req;
    const { ship } = await this.link.ask<{ ship: CodeShip }>(actor, hubId, dir, { op: 'ship' });
    return new CodeShipView(ship);
  }
}
