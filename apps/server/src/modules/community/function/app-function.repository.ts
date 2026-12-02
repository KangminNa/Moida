import { type Row, TableRepository } from '../../platform';
import { appFunctionCalls, appFunctions, appSecrets } from '../community.schema';
import type { AppFunctionCallRow, AppFunctionRow, AppSecretRow } from '../community.tables';
import { AppFunctionCall } from './app-function-call';
import { AppFunctionSet } from './app-function-set';
import { AppSecret } from './app-secret';

// 앱 함수의 표 셋 (docs/앱함수.md): 함수 묶음 · 비밀값 · 호출 기록. 묶음은 앱마다 한 줄이라 load · lock의 첫 값은 앱 id다.
// 묶음의 다음 스케줄(next_due_at)이 바뀌면 같은 트랜잭션에서 스케줄 에이전트를 깨운다.
export class AppFunctionSetRepository extends TableRepository<AppFunctionRow, AppFunctionSet> {
  static readonly DUE_JOB = 'community.functions';
  protected readonly table = appFunctions;
  protected readonly noun = '함수';
  protected override readonly dueWake = [
    AppFunctionSetRepository.DUE_JOB,
    ['next_due_at'],
  ] as const;

  protected toEntity(row: AppFunctionRow): AppFunctionSet {
    return AppFunctionSet.restore(row);
  }

  protected override select(appId: string, _id: string, lock: boolean): Promise<readonly Row[]> {
    return this.rows(appFunctions, { app_id: appId }, { lock });
  }

  /** 앱의 함수 묶음 (없으면 null). lock이면 잠근다 */
  ofApp(appId: string, lock = false): Promise<AppFunctionSet | null> {
    return this.findOne({ app_id: appId }, { lock });
  }

  /** 지운 앱의 함수 묶음과 비밀값 (같은 묶음의 두 표, 호출 기록은 보관 기간까지 남긴다) */
  async dropApp(appId: string): Promise<void> {
    await this.deleteRows(appFunctions, { app_id: appId });
    await this.deleteRows(appSecrets, { app_id: appId });
  }

  /** 스케줄의 때가 된 묶음들 (잠그고, 다른 에이전트가 잡은 것은 건너뛴다) */
  async dueSets(now: Date): Promise<AppFunctionSet[]> {
    const rows = await this.sql<AppFunctionRow[]>`
      SELECT * FROM community.app_functions
      WHERE next_due_at IS NOT NULL AND next_due_at <= ${now}
      ORDER BY next_due_at LIMIT 50 FOR UPDATE SKIP LOCKED`;
    return rows.map((row) => AppFunctionSet.restore(row));
  }
}

export class AppSecretRepository extends TableRepository<AppSecretRow, AppSecret> {
  protected readonly table = appSecrets;
  protected readonly noun = '비밀';

  protected toEntity(row: AppSecretRow): AppSecret {
    return AppSecret.restore(row);
  }

  /** 앱의 비밀값들 (이름 순서) */
  ofApp(appId: string, lock = false): Promise<AppSecret[]> {
    return this.find({ app_id: appId }, { order: ['name'], lock });
  }

  /** 서버 키 교체: 모든 비밀값 (잠근다) */
  all(): Promise<AppSecret[]> {
    return this.find({}, { order: ['id'], lock: true });
  }

  async remove(secret: AppSecret): Promise<void> {
    await this.deleteRows(appSecrets, { id: secret.id });
  }
}

export class AppFunctionCallRepository extends TableRepository<
  AppFunctionCallRow,
  AppFunctionCall
> {
  protected readonly table = appFunctionCalls;
  protected readonly noun = '호출 기록';

  protected toEntity(row: AppFunctionCallRow): AppFunctionCall {
    return AppFunctionCall.restore(row);
  }

  /** 보관 기간이 지난 기록을 지운다. 지운 수 */
  async trim(before: Date): Promise<number> {
    const done = await this.sql`
      DELETE FROM community.app_function_calls WHERE started_at < ${before}`;
    return done.count;
  }
}
