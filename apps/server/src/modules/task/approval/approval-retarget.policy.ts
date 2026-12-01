import { RuleViolation } from '../../platform';
import { Task } from '../task/task';
import { Approval } from './approval';

// 대상의 지금 버전으로 올리는 승인 (2026-12-01, 사용자 "안되는건 승인 결재 올리면 되잖아"). 지금은 글 발행 하나.
//   올릴 때: AI가 기억한 옛 버전 대신 글의 지금 버전 (ApprovalService, platform Lookups 'post-version')
//   승인 뒤 글만 바뀌어 막히면: 실패로 끝내지 않고 바뀐 버전으로 다시 올린다. 사람(검수 승인이면 검수자)이 바뀐 내용을 다시 본다
// approval.ts가 300줄을 넘지 않게 나눴다 (AppApproval과 같다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 결재 만들기 한 곳
export class ApprovalRetarget {
  static readonly ACTIONS: readonly string[] = ['blog.post.publish'];

  /** 승인한 결재를 바뀐 버전으로 다시 올린다: 같은 작업 · 에이전트 · 대화 · 동작, 작업은 다시 승인을 기다린다 */
  static of(prev: Approval, task: Task, version: number, now: Date): Approval {
    if (!ApprovalRetarget.ACTIONS.includes(prev.action) || !prev.approved)
      throw new RuleViolation('다시 올릴 수 있는 승인이 아니에요');
    if (version === prev.targetVersion) throw new RuleViolation('같은 버전이에요');
    const again = Approval.open(
      {
        space_id: task.spaceId,
        task_id: prev.taskId,
        agent_id: prev.agentId,
        action: prev.action,
        target_kind: prev.targetKind,
        target_id: prev.targetId,
        target_version: version,
        note: `승인 뒤 바뀐 내용이라 다시 올려요 (버전 ${prev.targetVersion} → ${version})`,
        chat_id: prev.chatId,
      },
      now,
    );
    task.waitFor(now);
    task.log(Task.LOG_WRITE, `승인 다시 요청: ${prev.action} (버전 ${version})`, 0, now);
    return again;
  }
}
