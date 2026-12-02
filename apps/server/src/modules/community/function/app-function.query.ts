import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  BlobStore,
  Database,
  FunctionActor,
  Lookups,
  NotFound,
} from '../../platform';
import { appFunctions, appSecrets } from '../community.schema';
import type { AppFunctionCallRow, AppFunctionRow, AppSecretRow } from '../community.tables';
import type { FunctionAppInput, FunctionFileInput } from './app-function.input';
import { AppFunctionsView, FunctionEgressView } from './app-function.view';

// 앱 함수 읽기 (docs/앱함수.md). 콘솔의 함수 탭(관리자만) · 함수 칸이 받아 가는 코드 파일 · 나가는 프록시가 묻는 나갈 주소.
// 앞의 하나는 관리자, 뒤의 둘은 호출 토큰의 요청자(FunctionActor)만: 그 앱의 지금 코드 · 지금 outbound만 답한다
@Injectable()
export class AppFunctionQuery extends BaseQuery {
  static readonly RECENT_CALLS = 50;

  constructor(
    db: Database,
    private readonly lookups: Lookups,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  /** 콘솔의 함수 탭: 함수 · 계기 · 나갈 주소 · 비밀 이름(값 없음) · 최근 호출 */
  async ofApp(actor: Actor, req: FunctionAppInput): Promise<AppFunctionsView> {
    actor.assertOwner();
    await this.lookups.assertVisible('app', actor, [req.appId], '없는 앱이에요');
    const set = await this.row(appFunctions, { app_id: req.appId });
    const secrets = await this.rows(
      appSecrets,
      { app_id: req.appId },
      { order: ['name'], columns: ['id', 'name', 'updated_at'] },
    );
    const calls = await this.sql<AppFunctionCallRow[]>`
      SELECT id, fn, trigger, seq, result, started_at, ms, log, error
      FROM community.app_function_calls WHERE app_id = ${req.appId}
      ORDER BY started_at DESC LIMIT ${AppFunctionQuery.RECENT_CALLS}`;
    return new AppFunctionsView(
      set as AppFunctionRow | null,
      secrets as Pick<AppSecretRow, 'name' | 'updated_at'>[],
      calls,
    );
  }

  /** 다음 스케줄 (스케줄 에이전트가 깰 때). 없으면 null */
  async nextDue(actor: Actor): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<{ at: Date | null }[]>`
      SELECT min(next_due_at) AS at FROM community.app_functions`;
    return row?.at ?? null;
  }

  /** 함수 칸이 받아 가는 코드 파일: 그 앱의 지금 코드에 든 해시만 (다른 파일 · 다른 앱의 코드는 없는 것과 같다) */
  async file(actor: Actor, req: FunctionFileInput): Promise<Readable> {
    const fn = FunctionActor.require(actor);
    const set = await this.row(appFunctions, { app_id: fn.appId }, { columns: ['code'] });
    const code = (set?.code ?? {}) as Record<string, string>;
    if (!Object.values(code).includes(req.hash)) throw new NotFound('없는 파일이에요');
    return this.blobs.open(req.hash);
  }

  /** 나가는 프록시의 확인: 이 호출 앱이 moida.json에 적은 나갈 주소 */
  async egress(actor: Actor): Promise<FunctionEgressView> {
    const fn = FunctionActor.require(actor);
    const set = await this.row(appFunctions, { app_id: fn.appId }, { columns: ['outbound'] });
    return new FunctionEgressView(set?.outbound ?? []);
  }
}
