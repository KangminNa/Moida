import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { type Actor, AgentActor } from '../base/actor';
import { BaseService } from '../base/base-service';
import { RequestTrace } from '../http/request-trace';
import type { ErrorMarkSettledBy } from '../platform.tables';
import type { SettleErrorMarkInput } from './error-mark.input';
import { ErrorMarkQuery } from './error-mark.query';
import { ErrorMarkRepository } from './error-mark.repository';
import type { ErrorMarkView } from './error-mark.view';
import { ErrorMarkLog } from './error-mark-log';
import { ErrorSighting, type ErrorSightingRow } from './error-sighting.policy';

// 오류 모으기의 쓰기 (스스로 고치기, 2026-12-12).
//   남기기   요청의 알 수 없는 오류 · 5xx(RequestTrace가 알린다)와 다른 모듈이 알린 실패(task의 실패한 일).
//            응답을 늦추지 않게 기다리지 않고, 남기지 못하면 서버 로그에 적는다. 내려가기 전에 남은 쓰기를 기다린다
//   정하기   관리자 · 에이전트(Moda)가 상태를 정한다 (ErrorMark)
//   조용함   고치는 중인 것이 배포 뒤 조용하면 고친 것으로 (ErrorMarkQuietJob)
@Injectable()
export class ErrorMarkService
  extends BaseService
  implements OnModuleInit, BeforeApplicationShutdown
{
  private readonly logger = new Logger('오류 모으기');
  private readonly pending = new Set<Promise<void>>();
  private readonly watcher = (
    req: Parameters<typeof ErrorSighting.fromRequest>[0],
    error: unknown,
  ) => this.keep(ErrorSighting.fromRequest(req, error));

  onModuleInit(): void {
    RequestTrace.watch(this.watcher);
  }

  async beforeApplicationShutdown(): Promise<void> {
    RequestTrace.unwatch(this.watcher);
    await Promise.allSettled([...this.pending]);
  }

  /** 본 오류 하나를 남긴다 (서버 자신만: 다른 모듈의 처리기가 SystemActor로 부른다) */
  async note(actor: Actor, seen: ErrorSightingRow): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction((tx) => new ErrorMarkLog(tx).note(seen));
  }

  /** 상태를 정한다 (관리자 · 작업 토큰). 없으면 404, 바꿀 수 없는 상태면 422 */
  async settle(actor: Actor, req: SettleErrorMarkInput): Promise<ErrorMarkView> {
    const space = ErrorMarkQuery.spaceOf(actor);
    const by: ErrorMarkSettledBy = actor instanceof AgentActor ? 'agent' : 'owner';
    return this.transaction(async (tx) => {
      const marks = new ErrorMarkRepository(tx);
      const mark = await marks.lock(space, req.id);
      mark.settle(req.state, req.note, by, new Date());
      await marks.save(mark);
      return mark.view();
    });
  }

  /** 배포 뒤 조용해진 고치는 중인 오류를 고친 것으로. 고친 수 */
  quiet(actor: Actor, now: Date, since: Date, quietMs: number): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction((tx) => new ErrorMarkLog(tx).quiet(now, since, quietMs));
  }

  /** 기다리지 않고 남긴다 (요청의 응답 · 다른 일을 막지 않게) */
  private keep(seen: ErrorSightingRow): void {
    const write = this.transaction((tx) => new ErrorMarkLog(tx).note(seen))
      .catch((failure: unknown) =>
        this.logger.error(
          `오류를 남기지 못했어요 (${seen.source} ${seen.place}): ${String(failure)}`,
        ),
      )
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
  }
}
