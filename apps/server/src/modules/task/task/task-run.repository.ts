import { BaseRepository, type Row, RuleViolation } from '../../platform';
import type { TaskRunNew, TaskRunRow } from '../task.tables';
import type { Task } from './task';
import type { ReportProgressInput } from './task.input';

// 실행 기록(task.task_runs)을 읽고, 러너가 뒤에 알려 오는 칸을 채운다. 넣기는 작업과 한 번에 저장해야 해서 TaskRepository.saveParts가 한다.
// 작업마다 마지막으로 빌려 준 실행(seq가 가장 큰 것)이 지금 실행이다. 같은 러너가 같은 일을 다시 빌리면(승인 뒤 바로 깨어남 · 임대가 끝남)
// 러너만 견줘서는 앞 실행과 지금 실행을 가리지 못해, 앞 실행이 쓰다 만 글로 일이 끝났다 (2026-12-24)
export class TaskRunRepository extends BaseRepository<Task> {
  protected toEntity(_row: Row): Task {
    throw new Error('task_runs는 줄 그대로 읽는다');
  }

  /**
   * 진행 보고를 보낸 실행의 몫이 끝났는가: 일이 대기열로 돌아갔거나 다른 실행이 맡았다. 작업을 잠근 뒤에 부른다.
   * 이 러너의 실행이 아니면 RuleViolation. runId를 보내지 않는 옛 러너는 지금처럼 러너만 견준다
   */
  async isOver(task: Task, runnerId: string, runId: string | null): Promise<boolean> {
    if (runId === null) {
      task.assertWorkedBy(runnerId);
      return false;
    }
    const [run] = await this.sql<{ last: boolean }[]>`
      SELECT NOT EXISTS (SELECT 1 FROM task.task_runs n WHERE n.task_id = r.task_id AND n.seq > r.seq) AS last
      FROM task.task_runs r
      WHERE r.id = ${runId} AND r.task_id = ${task.id} AND r.runner_id = ${runnerId}`;
    if (!run) throw new RuleViolation('이 러너의 실행이 아니에요');
    return !run.last || !task.workedBy(runnerId);
  }

  /** 지금 실행만 끝내고 · 돌려주고 · 결과물을 올린다. 앞 실행이 늦게 보낸 것이면 RuleViolation */
  async assertCurrent(task: Task, runnerId: string, runId: string | null): Promise<void> {
    if (await this.isOver(task, runnerId, runId)) throw TaskRunRepository.over();
  }

  static over(): RuleViolation {
    return new RuleViolation('다른 실행이 맡은 작업이에요').because('run_over');
  }

  /**
   * AI CLI가 알린 모델 · CLI 세션 id · 재개했는지와 시작할 때의 커밋을 그 실행에 한 번씩 남긴다 (이미 있으면 그대로).
   * 어느 실행인지 알리지 않는 옛 러너면 이 러너의 가장 최근 실행에. 실행 기록은 고치지 않는 표라 트리거가 비어 있는
   * 이 칸들과 끝의 커밋(left)을 채우는 것만 허락한다
   */
  async note(taskId: string, runnerId: string, req: ReportProgressInput): Promise<void> {
    if ([req.model, req.cliSession, req.resumed, req.workFrom].every((v) => v === null))
      return this.left(req.runId, req.workTo);
    await this.sql`
      UPDATE task.task_runs SET model = coalesce(model, ${req.model}),
        cli_session = coalesce(cli_session, ${req.cliSession}),
        resumed = coalesce(resumed, ${req.resumed}),
        work_from = coalesce(work_from, ${req.workFrom})
      WHERE (model IS NULL OR cli_session IS NULL OR resumed IS NULL OR work_from IS NULL) AND id = (
        SELECT id FROM task.task_runs WHERE task_id = ${taskId} AND runner_id = ${runnerId}
          AND (${req.runId}::uuid IS NULL OR id = ${req.runId})
        ORDER BY seq DESC LIMIT 1)`;
    await this.left(req.runId, req.workTo);
  }

  /** 끝낸 실행이 작업 폴더에 남긴 마지막 커밋. 회차가 어디까지 했는지는 ChatPullFix가 읽는다 */
  async left(runId: string | null, commit: string | null): Promise<void> {
    if (runId === null || commit === null) return;
    await this.sql`
      UPDATE task.task_runs SET work_to = ${commit} WHERE id = ${runId} AND work_to IS NULL`;
  }

  /**
   * 이 러너가 이 일을 그 AI 도구로 돌린 적이 있는가: 맡길 때 고른 엔진, 없으면 그때 에이전트 설정의 도구
   * (도는 사이 에이전트의 도구를 바꾸고 같은 러너가 다시 빌렸어도 앞 실행의 도구를 안다). 돌린 적이 없는 러너면 RuleViolation
   */
  async usedTool(task: Task, runnerId: string, tool: string): Promise<boolean> {
    const runs = await this.sql<{ tool: string | null }[]>`
      SELECT DISTINCT coalesce(v.settings->>'tool', a.tool) AS tool FROM task.task_runs r
      LEFT JOIN task.agents a ON a.id = r.agent_id
      LEFT JOIN task.agent_revisions v ON v.agent_id = r.agent_id AND v.revision = r.agent_revision
      WHERE r.task_id = ${task.id} AND r.runner_id = ${runnerId}`;
    if (runs.length === 0) throw new RuleViolation('다른 러너가 맡은 작업이에요');
    return runs.some((run) => task.toolFor(run.tool) === tool);
  }

  /** 같은 세션 키의 바로 앞 실행 (CLI 세션 재개 판단, RunLineage). run은 이번에 넣은 실행, 기록하지 않는 일이면 null */
  async before(run: TaskRunNew | null): Promise<TaskRunRow | null> {
    if (!run?.lineage) return null;
    const [row] = await this.sql<TaskRunRow[]>`
      SELECT * FROM task.task_runs
      WHERE space_id = ${run.space_id} AND lineage = ${run.lineage} AND id <> ${run.id}
      ORDER BY started_at DESC, id DESC LIMIT 1`;
    return row ?? null;
  }
}
