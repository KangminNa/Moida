import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, FunctionActor, NotFound } from '../../platform';
import type { ModuleCallInput } from './app-function.input';
import { AppFunctionSetRepository } from './app-function.repository';
import { FunctionModuleGateway } from './function-module.gateway';

// 함수 칸의 moida.module(플러그인).동작 (POST api/fn/modules/:plugin/:action, 2026-11-29, docs/앱함수.md 4장).
// 부른 함수의 앱이 보이는 버전의 moida.json modules에 적은 플러그인만 (아니면 404), 켜진 플러그인의 방문자 동작만 돈다
// (끈 플러그인 · 관리 동작 · 승인이 필요한 일(여러 사람에게 보내기)은 없는 것과 같다, 원칙 7). 트랜잭션은 열지 않는다:
// 플러그인의 쓰기 동작은 platform이 자기 트랜잭션에서 돌린다
@Injectable()
export class FunctionModuleService extends BaseService {
  constructor(
    db: Database,
    private readonly modules: FunctionModuleGateway,
  ) {
    super(db);
  }

  async call(actor: Actor, req: ModuleCallInput): Promise<unknown> {
    const fn = FunctionActor.require(actor);
    const set = await new AppFunctionSetRepository(this.db.sql).ofApp(fn.appId);
    if (!set) throw new NotFound('없는 앱이에요');
    set.assertModule(req.plugin);
    return this.modules.run(fn.appId, fn.appSpaceId, req.plugin, req.action, req.input);
  }
}
