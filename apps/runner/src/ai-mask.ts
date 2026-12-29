import { randomBytes } from 'node:crypto';
import { extname } from 'node:path';
import { MaskHook, SecretScrubber } from '@moida/secrets';

/**
 * AI가 보는 글에서 비밀값을 가린다 (docs/비밀가리기.md). 지시문은 러너가 넘기기 직전에, Claude Code의 도구 결과는 훅이.
 * 열쇠는 러너가 켜질 때마다 새로 만든다: 러너를 다시 켜면 같은 값의 이름표가 달라질 뿐이다
 */
export class AiMask {
  private static readonly KEY = randomBytes(16).toString('hex');
  private static readonly SCRUBBER = new SecretScrubber(AiMask.KEY);

  static hide(text: string): string {
    return AiMask.SCRUBBER.scrub(text);
  }

  /** Claude Code settings.json의 hooks. 러너와 같은 node로 돌린다. more: PostToolUse에 더할 다른 훅 */
  static hooks(more: readonly object[] = []): object {
    const loader =
      extname(MaskHook.script) === '.ts' ? ['-r', require.resolve('@swc-node/register')] : [];
    const args = [...loader, MaskHook.script, AiMask.KEY];
    const { PostToolUse = [], ...rest } = MaskHook.settings(process.execPath, args);
    return { ...rest, PostToolUse: [...PostToolUse, ...more] };
  }
}
