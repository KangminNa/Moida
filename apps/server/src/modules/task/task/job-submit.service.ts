import { Injectable } from '@nestjs/common';
import { Actor, BaseService, Idempotency, type Sql } from '../../platform';
import { ClaimCheck } from '../source/claim-check.policy';
import { SourceRepository } from '../source/source.repository';
import { AiTestResult } from './ai-test-result';
import { JobService } from './job.service';
import type { SubmitResultInput } from './submit-result.input';
import { Task } from './task';
import { TaskRepository } from './task.repository';
import { TaskRunRepository } from './task-run.repository';

// 러너가 일을 끝낸다 (MCP submit_result, JobService에서 나눔 2026-12-02). 결과 글의 출처 단락은 그 일의 출처 장부와 맞춰
// 하네스 검사 "출처"를 더한다 (Moida 2 찾기, ClaimCheck). 같은 request_id는 처음 결과를 돌려준다
@Injectable()
export class JobSubmitService extends BaseService {
  private static readonly SUBMIT = 'submit_result';

  /** 끝내기. 살아 있는 임대를 쥔 지금 실행만 된다. 같은 request_id는 처음 결과를 돌려준다 */
  async submit(actor: Actor, req: SubmitResultInput): Promise<Task> {
    actor.assertCan(Actor.RUN);
    const [spaceId, runnerId] = JobService.runnerAt(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const once = new Idempotency(tx, runnerId, req.requestId, JobSubmitService.SUBMIT);
      const before = await once.previous();
      if (before) return tasks.load(spaceId, String(before.taskId));
      const task = await tasks.lock(spaceId, req.taskId);
      const runs = new TaskRunRepository(tx);
      await runs.assertCurrent(task, runnerId, req.runId);
      const result =
        req.status === Task.DONE ? await this.sourced(tx, task, req.result, now) : req.result;
      task.submit(runnerId, req.status, result, req.error, now);
      await tasks.save(task);
      await runs.left(req.runId, req.workTo);
      // 팀원 기다리기: 끝나지 않은 하위 작업을 두고 마무리했으면 그 일은 멈춘다 (먼저 깨어난 뒤).
      // 승인을 기다리는 일은 관리자가 정하게 둔다 (대화의 결과 카드에 실린다). 잠그는 순서는 위 작업 → 아래 작업
      if (task.ended)
        for (const left of await tasks.lockOpenDescendants(task.id, true)) {
          left.cancel(now);
          await tasks.save(left);
        }
      await AiTestResult.note(tx, task, now);
      await once.remember({ taskId: task.id });
      return task;
    });
  }

  /** 결과 글의 출처 단락을 읽어 출처 검사 한 줄을 하네스 검사에 더한다 (Moida 2 찾기, ClaimCheck) */
  private async sourced(tx: Sql, task: Task, result: Readonly<Record<string, unknown>>, now: Date) {
    const sources = new SourceRepository(tx);
    const facts = await sources.claimTask(task.id);
    const claims = ClaimCheck.parse(typeof result.text === 'string' ? result.text : '');
    if (facts === null || (claims.length === 0 && !ClaimCheck.required(facts))) return result;
    return ClaimCheck.attach(
      result,
      ClaimCheck.judge(claims, await sources.pagesIn(task.id), facts, now),
    );
  }
}
