import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  Lookups,
  NotFound,
  SecretBox,
  SystemActor,
} from '../../platform';
import type { FunctionsShownInput, SecretInput } from './app-function.input';
import {
  AppFunctionCallRepository,
  AppFunctionSetRepository,
  AppSecretRepository,
} from './app-function.repository';
import { AppFunctionCall } from './app-function-call';
import { AppFunctionSet } from './app-function-set';
import { AppSecret } from './app-secret';

// 앱 함수의 묶음 · 비밀값 · 기록 관리 (docs/앱함수.md). 부르는 일은 FunctionCallService가 한다.
// - 맞추기(apply): 보이는 버전의 선언으로 함수 묶음을 바꾼다 (에이전트, blog.app_code.shown). 두 번 받아도 같다.
// - 비밀값: 관리자만 넣고 지운다 (원칙 8: AI · 에이전트의 제안으로는 넣지 않는다). 이름은 선언한 것만.
// - 지운 앱의 묶음 · 비밀값을 지우고(dropApp), 보관 기간이 지난 호출 기록을 지운다(trim), 서버 키를 바꾸면 비밀값을 다시 잠근다
@Injectable()
export class AppFunctionService extends BaseService {
  constructor(
    db: Database,
    private readonly lookups: Lookups,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  /** 보이는 버전의 함수 선언에 맞춘다. 함수가 없는 버전이면 묶음을 비운다 (스케줄도 멈춘다) */
  async apply(actor: Actor, spaceId: string, req: FunctionsShownInput): Promise<void> {
    actor.assertOwnerOrSystem();
    const now = new Date();
    await this.transaction(async (tx) => {
      const sets = new AppFunctionSetRepository(tx);
      const before = await sets.ofApp(req.appId, true);
      // 함수가 없는 버전도 보인 순서는 남긴다: 늦게 온 앞 버전의 사건이 함수를 되살리지 않게 (ShownOrder)
      if (!before && Object.keys(req.functions).length === 0 && req.order === null) return;
      const set = before ?? AppFunctionSet.open(spaceId, req.appId, req.seq, now);
      set.declare(
        req.seq,
        req.order,
        req.functions,
        req.outbound,
        req.secrets,
        req.code,
        req.modules,
        now,
      );
      await sets.save(set);
    });
  }

  /** 지운 앱의 함수 묶음과 비밀값 (blog.app.changed deleted). 호출 기록은 보관 기간까지 남는다 */
  async dropApp(actor: Actor, appId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    await this.transaction((tx) => new AppFunctionSetRepository(tx).dropApp(appId));
  }

  /** 관리자가 비밀값을 넣거나 바꾼다. 선언하지 않은 이름은 422 */
  async setSecret(actor: Actor, req: SecretInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.lookups.assertVisible('app', actor, [req.appId], '없는 앱이에요');
    const value = req.value ?? '';
    const now = new Date();
    await this.transaction(async (tx) => {
      const set = await new AppFunctionSetRepository(tx).ofApp(req.appId);
      AppSecret.assertDeclared(req.name, set?.secretNames ?? []);
      const secrets = new AppSecretRepository(tx);
      const kept = (await secrets.ofApp(req.appId, true)).find((s) => s.name === req.name);
      if (kept) kept.replace(value, this.box, now);
      await secrets.save(
        kept ?? AppSecret.open(spaceId, req.appId, req.name, value, this.box, now),
      );
    });
  }

  /** 관리자가 비밀값을 지운다 (선언에서 빠진 이름의 값도). 없으면 404 */
  async removeSecret(actor: Actor, req: SecretInput): Promise<void> {
    actor.assertOwner();
    await this.lookups.assertVisible('app', actor, [req.appId], '없는 앱이에요');
    await this.transaction(async (tx) => {
      const secrets = new AppSecretRepository(tx);
      const kept = (await secrets.ofApp(req.appId, true)).find((s) => s.name === req.name);
      if (!kept) throw new NotFound('넣지 않은 비밀이에요');
      await secrets.remove(kept);
    });
  }

  /** 서버 키를 바꾼 뒤 비밀값을 지금 키로 다시 잠근다 (SecretRotation). 다시 잠근 수 */
  async resealSecrets(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const secrets = new AppSecretRepository(tx);
      let count = 0;
      for (const secret of await secrets.all())
        if (secret.reseal(this.box)) {
          await secrets.save(secret);
          count += 1;
        }
      return count;
    });
  }

  /** 보관 기간(30일)이 지난 호출 기록을 지운다. 지운 수 */
  async trim(actor: Actor, now: Date): Promise<number> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    return this.transaction((tx) =>
      new AppFunctionCallRepository(tx).trim(AppFunctionCall.keptSince(now)),
    );
  }
}
