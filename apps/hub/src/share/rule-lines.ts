import type { PushCaller } from '@moida/transcript';
import { HintText } from './hint-text';

/** 되풀이된 지적의 규칙을 붙일 글로 (docs/세션.md 12장, 틀 context-rules). 서버가 이미 10줄 · 1,000자로 줄여 준다 */
// biome-ignore lint/complexity/noStaticOnlyClass: 규칙 목록 → 글 한 곳
export class RuleLines {
  static async ask(server: PushCaller, repo: string | null, cwd: string | null): Promise<string> {
    const reply = await server.call('session_rules', {
      ...(repo ? { repo } : {}),
      ...(cwd ? { cwd } : {}),
    });
    if ('refused' in reply) return '';
    const rules = Array.isArray(reply.value.rules) ? reply.value.rules : [];
    const lines = rules.flatMap((r: { rule?: unknown }) =>
      typeof r?.rule === 'string' ? [`- ${r.rule}`] : [],
    );
    return lines.length
      ? HintText.of('context-rules').replace('{{lines}}', () => lines.join('\n'))
      : '';
  }
}
