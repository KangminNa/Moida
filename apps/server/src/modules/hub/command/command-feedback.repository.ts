import { ChangeSignal, TableRepository } from '../../platform';
import { commandFeedback } from '../hub.schema';
import type { CommandFeedbackRow } from '../hub.tables';
import { CommandRepository } from './command.repository';
import { CommandFeedback } from './command-feedback';

// hub.command_feedback ↔ CommandFeedback. 큐는 공간마다 하나씩 돈다 (working이 있으면 다음 것을 꺼내지 않는다)
export class CommandFeedbackRepository extends TableRepository<
  CommandFeedbackRow,
  CommandFeedback
> {
  protected readonly table = commandFeedback;
  protected readonly noun = '명령 피드백';

  protected toEntity(row: CommandFeedbackRow): CommandFeedback {
    return CommandFeedback.restore(row);
  }

  /** 그 스크립트의 피드백이 이미 있는가 (처리기가 두 번 불려도 하나) */
  async hasScript(scriptId: string): Promise<boolean> {
    return (await this.findOne({ script_id: scriptId })) !== null;
  }

  /** 화면을 보며 하는 일(desktop.do)인가: 정해진 단계가 없어 명령이 되지 않고, 앱별 사용법이 배운다 (V3b) */
  async byScreen(scriptId: string): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM hub.scripts s, jsonb_array_elements(s.script->'steps') step
      WHERE s.id = ${scriptId} AND step->>'verb' = 'do' LIMIT 1`;
    return rows.length > 0;
  }

  /** 허락받은 남이 시킨 스크립트인가 (O5b) */
  async byGuest(scriptId: string): Promise<boolean> {
    const rows = await this.sql`SELECT 1 FROM hub.scripts WHERE id = ${scriptId} AND guest`;
    return rows.length > 0;
  }

  /**
   * 같은 일(task)에서 since 뒤에 명령으로 돌다 실패한 스크립트의 명령 이름 · 판 (가장 최근 것).
   * 이벤트 차례와 상관없게 피드백이 아니라 스크립트를 본다
   */
  async failedIn(
    spaceId: string,
    taskId: string,
    since: Date,
  ): Promise<{ name: string; revision: number } | null> {
    const [row] = await this.sql<{ name: string; revision: number }[]>`
      SELECT command_name AS name, command_revision AS revision FROM hub.scripts
      WHERE space_id = ${spaceId} AND task_id = ${taskId} AND status = 'failed'
        AND command_name IS NOT NULL AND dry_run = false AND ended_at >= ${since}
      ORDER BY ended_at DESC LIMIT 1`;
    return row ?? null;
  }

  /** 꺼낸 지 before보다 오래된 것 (잠가서) */
  async stale(spaceId: string, before: Date): Promise<CommandFeedback[]> {
    const rows = await this.sql<CommandFeedbackRow[]>`
      SELECT * FROM hub.command_feedback
      WHERE space_id = ${spaceId} AND state = 'working' AND taken_at < ${before}
      ORDER BY id FOR UPDATE`;
    return rows.map((r) => this.toEntity(r));
  }

  /** 다음에 꺼낼 것: before보다 먼저 쌓인 가장 오래된 queued. 공간에 working이 있으면 없다 */
  async next(spaceId: string, before: Date): Promise<CommandFeedback | null> {
    const [row] = await this.sql<CommandFeedbackRow[]>`
      SELECT * FROM hub.command_feedback f
      WHERE f.space_id = ${spaceId} AND f.state = 'queued' AND f.created_at <= ${before}
        AND NOT EXISTS (SELECT 1 FROM hub.command_feedback w
          WHERE w.space_id = ${spaceId} AND w.state = 'working')
      ORDER BY f.id LIMIT 1 FOR UPDATE SKIP LOCKED`;
    return row ? this.toEntity(row) : null;
  }

  /** 웹의 명령 화면(정리 큐)이 다시 읽게 명령과 같은 신호를 보낸다 */
  protected override async saveParts(item: CommandFeedback): Promise<void> {
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(item.spaceId, CommandRepository.SIGNAL, item.id),
    ]);
  }
}
