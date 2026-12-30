import type { GhCli } from './gh-cli';

// GitHub 로그인: 공식 명령 `gh auth login --web`을 앱이 대신 돌린다. 터미널이 아니라 한 번 쓰는 코드와 주소만 적고
// 사람이 브라우저에서 승인할 때까지 기다린다. 끝나면 git도 이 로그인을 쓰게 한다 (gh auth setup-git)
export class GhLogin {
  /** GitHub의 코드가 살아 있는 시간 */
  private static readonly LIMIT_MS = 15 * 60_000;
  private static readonly CODE = /one-time code:?\s*\(?([A-Z0-9]{4}-[A-Z0-9]{4})\b/i;

  constructor(
    private readonly gh: GhCli,
    private readonly limitMs = GhLogin.LIMIT_MS,
  ) {}

  /** 잘 끝났거나 사람이 멈췄으면 null, 아니면 까닭 한 줄 */
  async run(onCode: (code: string) => void, stop: AbortSignal): Promise<string | null> {
    const left = AbortSignal.any([stop, AbortSignal.timeout(this.limitMs)]);
    let told = false;
    const { code } = await this.gh.run(
      ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'],
      left,
      (err) => {
        const found = told ? null : GhLogin.CODE.exec(err)?.[1];
        if (!found) return;
        told = true;
        onCode(found);
      },
    );
    if (stop.aborted) return null;
    if (left.aborted) return '15분 안에 로그인을 마치지 못했어요';
    if (code !== 0)
      return told
        ? '로그인을 마치지 못했어요'
        : '로그인 코드를 받지 못했어요. 인터넷 연결을 확인해 주세요';
    await this.gh.run(['auth', 'setup-git', '--hostname', 'github.com']);
    return null;
  }
}
