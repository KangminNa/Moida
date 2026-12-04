import type { Task } from '../task/task';
import type { SourcedRule } from './hook-rules.policy';

/** 승인 받기 훅의 payload (승인 요청에 실린다): 도구 · 입력을 알아보는 값 · 까닭 · 출처 */
interface HookAskRow {
  tool: string;
  digest: string;
  reason: string;
  source: string;
}

// before_tool의 승인 받기 (docs/운영.md D28 · 13.5 P5): 맞는 규칙이 ask면 서버가 그 자리에서 승인(task.hook.tool)을 올리고
// 일은 승인을 기다린다 (request_approval과 같다). 승인하면 같은 일이 다시 대기열로 가고, 그 도구 · 입력(digest)은
// 그 일 안에서 다시 묻지 않는다 (payload.hook_allowed, 러너가 틀 hooks로 알린다). 반려면 일을 멈춘다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. HookService · Approval이 쓴다
export class HookAsk {
  static readonly ACTION = 'task.hook.tool';
  static readonly TARGET = 'task';
  private static readonly ALLOWED_MAX = 20;

  /** 승인 요청 (Approval.request에 넘길 칸 · payload) */
  static request(task: Task, tool: string, digest: string, hit: SourcedRule) {
    const reason = hit.rule.reason || '훅이 승인을 받게 한 도구예요';
    const payload: HookAskRow = { tool, digest, reason, source: hit.source };
    return {
      fields: {
        action: HookAsk.ACTION,
        target_kind: HookAsk.TARGET,
        target_id: task.id,
        target_version: task.version,
        note: `${tool}: ${reason}`,
      },
      payload: { ...payload },
    };
  }

  /** 승인한 호출을 작업 payload의 hook_allowed에 더한다 (Task.declare). 오래된 것부터 밀어낸다 */
  static answered(
    payload: unknown,
  ): (task: Readonly<Record<string, unknown>>) => Record<string, unknown> {
    const p = payload as HookAskRow;
    return (task) => {
      const before = Array.isArray(task.hook_allowed) ? (task.hook_allowed as HookAskRow[]) : [];
      const next = [...before.filter((a) => a.digest !== p.digest), p].slice(-HookAsk.ALLOWED_MAX);
      return { ...task, hook_allowed: next };
    };
  }
}
