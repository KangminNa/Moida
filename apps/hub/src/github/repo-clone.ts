import { rm } from 'node:fs/promises';
import type { Git } from '../workspace/git';
import { RepoRemote } from '../workspace/repo-remote';
import { GhCli } from './gh-cli';
import type { RepoSource } from './repo-address';

/** 받는 단계마다 막대에서 차지하는 자리 [시작, 길이] */
const STAGES: Readonly<Record<string, readonly [number, number]>> = {
  'Receiving objects': [0, 80],
  'Resolving deltas': [80, 10],
  'Updating files': [90, 10],
};
const STAGE = /(Receiving objects|Resolving deltas|Updating files):\s+(\d{1,3})%/g;

/** git이 못 받은 까닭을 사람의 말로 */
export function cloneTrouble(said: string): string {
  if (/SAML SSO|organization has enabled/i.test(said))
    return '조직의 추가 승인(SSO)이 필요해요. 브라우저에서 그 조직에 로그인한 뒤 다시 해 주세요';
  if (
    /repository .*not found|does not (exist|appear to be a git)|access denied|HTTP 403|error: 403/i.test(
      said,
    )
  )
    return '저장소를 찾지 못했거나 볼 권한이 없어요';
  if (RepoRemote.LOGIN.test(said))
    return '이 주소에 로그인하지 못했어요. 주소와 이 컴퓨터의 git 로그인을 확인해 주세요';
  if (/Could not resolve host|unable to access|Connection (refused|timed out|reset)/i.test(said))
    return '저장소에 닿지 않아요. 인터넷 연결과 주소를 확인해 주세요';
  if (/No space left|disk full/i.test(said)) return '디스크에 남은 자리가 없어요';
  return `받지 못했어요: ${said.replace(/\s+/g, ' ').trim().slice(-160)}`;
}

// 저장소 받기. 받는 저장소의 훅과 하위 저장소는 돌리거나 따라가지 않고, 비밀번호를 묻는 창도 띄우지 않는다.
// 실패하거나 멈추면 방금 만든 폴더만 지운다
export class RepoClone {
  constructor(
    private readonly git: Git,
    private readonly gh: GhCli,
    /** 받는 통로 (시험은 file도) */
    private readonly protocols = 'https:ssh',
  ) {}

  /** to는 방금 만든 빈 폴더. 잘 끝나면 null, 아니면 까닭 */
  async run(
    from: RepoSource,
    to: string,
    onPercent: (percent: number) => void,
    stop: AbortSignal,
  ): Promise<string | null> {
    let last = 0;
    const heard = (text: string) => {
      for (const [, stage = '', done] of text.matchAll(STAGE)) {
        const [start, size] = STAGES[stage] as readonly [number, number];
        const percent = Math.min(100, Math.floor(start + (size * Number(done)) / 100));
        if (percent > last) {
          last = percent;
          onPercent(percent);
        }
      }
    };
    // 앞의 빈 값이 다른 자격 도우미를 비운다: 이 로그인만 쓴다
    const ssh = /^(ssh:|[^/]+@)/.test(from.url);
    const helper = from.github && !ssh ? this.gh.helper() : null;
    const key = 'credential.https://github.com.helper';
    const { code, said } = await this.git.watch(
      to,
      [
        'clone',
        '--progress',
        '--no-recurse-submodules',
        ...(helper ? ['--config', `${key}=`, '--config', `${key}=${helper}`] : []),
        '--',
        from.url,
        '.',
      ],
      {
        ...this.git.env,
        PATH: GhCli.env(null).PATH,
        GIT_ALLOW_PROTOCOL: this.protocols,
        GH_TOKEN: undefined,
        GITHUB_TOKEN: undefined,
      },
      heard,
      stop,
    );
    if (code === 0 && !stop.aborted) return null;
    await rm(to, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    if (stop.aborted) return null;
    return code === null
      ? 'git을 찾지 못했어요. git을 설치하고 다시 해 주세요'
      : cloneTrouble(said);
  }
}
