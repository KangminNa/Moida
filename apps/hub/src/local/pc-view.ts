import type { LocalScripts } from './local-scripts';

// pc_* 도구의 답 (docs/허브.md 5j장)

/** MCP의 tools/call 결과 */
export interface ToolResult {
  readonly content: readonly Record<string, unknown>[];
  readonly isError?: boolean;
}

export function textResult(body: unknown, isError = false): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(body) }],
    ...(isError ? { isError } : {}),
  };
}

/** 서버의 ScriptView와 같은 모양. 끝 결과의 그림은 MCP image로 떼어 낸다 */
export function scriptResult(r: ReturnType<LocalScripts['get']>): ToolResult {
  const images: Record<string, unknown>[] = [];
  const outputs = (r.result as { outputs?: unknown } | null)?.outputs;
  const result = Array.isArray(outputs)
    ? {
        ...(r.result as object),
        outputs: outputs.map((o) => {
          const out = o as Record<string, unknown> | null;
          if (
            typeof out?.image !== 'string' ||
            typeof out.type !== 'string' ||
            !out.type.startsWith('image/')
          )
            return o;
          images.push({ type: 'image', data: out.image, mimeType: out.type });
          return { ...out, image: `[그림 ${images.length}]` };
        }),
      }
    : r.result;
  const body = {
    id: r.id,
    goal: r.goal,
    status: r.status,
    dryRun: r.dryRun,
    origin: 'local',
    summary: r.summary,
    escalation: r.escalation,
    waiting: r.waiting,
    l2Turns: r.l2Turns,
    createdAt: r.createdAt,
    endedAt: r.endedAt,
    ...(r.refused ? { refused: r.refused } : {}),
    result,
  };
  return { content: [{ type: 'text', text: JSON.stringify(body) }, ...images] };
}
