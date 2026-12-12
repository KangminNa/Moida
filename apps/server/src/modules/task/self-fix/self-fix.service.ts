import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, ErrorMarkQuery } from '../../platform';
import { ProjectRepository } from '../project/project.repository';
import { SelfFixPolicy } from './self-fix.policy';
import { SelfFixQuery } from './self-fix.query';

// Moida 고치기 일 열기 (2026-12-12, 서버 자신): 고치기를 켠 프로젝트마다 열린 오류 하나를 Moda의 일(self_fix)로 맡긴다.
// 읽기는 트랜잭션 밖에서, 맡기기는 프로젝트를 잠그고 이벤트(task.task.requested)로. 같은 오류 회차는 요청 id로 한 번이라 두 번 불려도 같다
@Injectable()
export class SelfFixService extends BaseService {
  constructor(
    db: Database,
    private readonly query: SelfFixQuery,
    private readonly marks: ErrorMarkQuery,
  ) {
    super(db);
  }

  /** 공간마다 맡긴 오류 수 */
  async offer(actor: Actor, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    let asked = 0;
    for (const project of await this.query.projects(actor)) {
      const space = project.space_id;
      const waiting = (await this.marks.waiting(actor, space, SelfFixPolicy.LOOK)).marks;
      if (waiting.length === 0) continue;
      const mark = SelfFixPolicy.pick(
        waiting,
        await this.query.open(actor, space),
        await this.query.since(actor, space, new Date(now.getTime() - SelfFixPolicy.DAY_MS)),
        await this.query.asked(actor, space, waiting.map(SelfFixPolicy.requestIdOf)),
      );
      if (mark === null) continue;
      await this.transaction(async (tx) => {
        const items = new ProjectRepository(tx);
        const item = await items.lock(space, project.id);
        item.askSelfFix(mark);
        await items.save(item);
      });
      asked += 1;
    }
    return asked;
  }
}
