import type { AgentUser } from './agent-user';
import type { SandboxRoom } from './sandbox-room';

/**
 * AI의 변경을 patch 하나로 모은다 (agent 권한으로, 사본에서 기준 커밋과의 차이). CodeStage에서 나눴다.
 * 러너는 AI의 .git에서 git을 돌리지 않는다: AI가 심은 훅 · 설정이 토큰을 가진 러너에서 돌지 않게
 */
// biome-ignore lint/complexity/noStaticOnlyClass: patch 하나를 만드는 한 곳
export class CodePatch {
  private static readonly TIMEOUT_MS = 2 * 60_000;
  /** 한 번에 올리는 변경의 한도 */
  private static readonly MAX = 20 * 1024 * 1024;

  /** patch. 실패면 그 이유 글 */
  static async of(
    agent: AgentUser,
    room: SandboxRoom,
    base: string,
    signal: AbortSignal,
  ): Promise<Buffer | string> {
    const options = { cwd: room.workDir, env: room.env(), timeoutMs: CodePatch.TIMEOUT_MS, signal };
    const added = await agent.exec('git', ['add', '-A'], options);
    if (!added.ok) return `바뀐 것을 모으지 못했어요 (git add ${added.how}): ${added.tail}`;
    const diff = await agent.exec(
      'git',
      [
        '-c',
        'core.quotePath=false',
        'diff',
        '--cached',
        '--binary',
        '--no-color',
        '--no-ext-diff',
        '--no-renames',
        base,
      ],
      { ...options, stdoutMax: CodePatch.MAX },
    );
    if (diff.ok && diff.stdout === null)
      return `바뀐 것이 너무 커서 올리지 않았어요 (${CodePatch.MAX / 1024 / 1024}MB 넘음)`;
    if (!diff.ok || diff.stdout === null)
      return `바뀐 것을 모으지 못했어요 (git diff ${diff.how}): ${diff.tail}`;
    return diff.stdout;
  }
}
