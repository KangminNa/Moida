import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { VerbContext } from '../hands';
import { type Fencing, NO_FENCE } from './fence';
import { FencePlace } from './fence-place';
import { devCommand } from './shell-dev';
import { devFetches } from './shell-fetch';
import { ShellPolicy } from './shell-policy';
import { ShellReach } from './shell-reach';
import { gitWords, ShellSafe } from './shell-safe';
import { ShellView } from './shell-view';
import { ShellWords } from './shell-words';

// 셸의 명령 하나를 어떻게 돌릴까 (docs/허브.md 8f-2장): 그대로 · 격리 안에서 · 그 컴퓨터의 사람에게 묻고 밖에서.
//   그대로: 파일을 보여 주기만 하는 명령. 저장소의 코드가 돌지 않는다
//   격리: 빌드 · 테스트 · git. 격리가 꺼져 있으면 묻는다
//   묻기: 모르는 명령, 인터넷이 드는 일(패키지 설치), 격리 안에서는 쓸모없는 것(Linux의 개발 서버)
// Windows에는 격리가 없어 대화마다 폴더마다 한 번만 묻는다

export type Where = Pick<VerbContext, 'allows'> & Partial<Pick<VerbContext, 'chat'>>;

export interface Decision {
  readonly how: 'plain' | 'fence' | 'ask';
  readonly place: FencePlace | null;
  /** 아는 명령인데 묻는 까닭 (확인 창에 보인다). 모르는 명령이면 null */
  readonly why: string | null;
  /** 허락하면 이 대화에서 이 폴더는 다시 묻지 않는다 */
  readonly once: string | null;
  /** 바꿔 돌릴 명령과 폴더 (git -C를 푼 것) */
  readonly argv?: readonly string[];
  readonly cwd?: string;
}

const PLAIN: Decision = { how: 'plain', place: null, why: null, once: null };
const ask = (why: string | null, once: string | null = null): Decision => ({
  how: 'ask',
  place: null,
  why,
  once,
});

/** 이력 · 상태를 보기만 하는 것 */
const GIT_READS = new Set(
  'log status diff show branch rev-parse ls-files blame shortlog describe reflog merge-base rev-list ls-tree remote worktree config grep'.split(
    ' ',
  ),
);
const NET = '인터넷이 필요해 격리 밖에서 돌아요';
/** 저장소의 git 설정에 적히면 받아 올 때 다른 프로그램이나 다른 곳으로 이어질 수 있는 것 */
const CALLS =
  /(^|\])\s*(\[\s*(include|includeif|credential|url)\b|(sshcommand|uploadpack|gitproxy|proxy|fsmonitor|hookspath|askpass|pager|helper|vcs|alternaterefscommand)\b)|\bext::/im;

export class ShellGate {
  /** 사람이 밖에서 돌리기를 허락했다 (outside) */
  static readonly OUTSIDE: Decision = ask(null);
  /** 허락받은 대화 + 폴더 (Windows) */
  private readonly rooms = new Set<string>();

  constructor(
    private readonly fence: Fencing = NO_FENCE,
    private readonly os: NodeJS.Platform = process.platform,
  ) {}

  /** cwd는 링크를 푼 실제 경로 */
  async decide(
    argv: readonly string[],
    cwd: string,
    verb: 'run' | 'start',
    at: Where,
  ): Promise<Decision> {
    if (ShellSafe.asks(argv, cwd)) return ask(null);
    if (ShellReach.leaves(argv, cwd, at))
      return ask('권한을 준 폴더 밖의 파일이나 비밀 파일을 읽어요');
    const program = ShellPolicy.program(argv);
    const args = argv.slice(1);
    if (program === 'git' && args[0] !== '--version') return this.git(argv, cwd, at);
    if (ShellView.of(argv) !== null || !devCommand(program, args, new ShellWords(cwd)))
      return PLAIN;
    const fetches = devFetches(program, args);
    // 저장소 안의 프로그램은 이름이 무엇이든 격리 안에서만
    if (fetches === 'local' && !/[/\\]/.test(argv[0] ?? '')) return PLAIN;
    if (fetches === 'net') return ask(NET);
    return this.fenced(ShellGate.place(cwd, at), verb, at);
  }

  /** 사람이 확인 창에서 허락했다 */
  allowed({ once }: Decision): void {
    if (once) this.rooms.add(once);
  }

  private async git(argv: readonly string[], cwd: string, at: Where): Promise<Decision> {
    const given = argv.slice(1);
    const { dir, args } = gitWords(given);
    const sub = args[0] ?? '';
    // 만들기만 하는 것. 아직 막을 저장소가 없다
    if (sub === 'init') return PLAIN;
    if (sub === 'pull') return ask('받아서 합치는 동안 저장소의 훅이 격리 밖에서 돌아요');
    const where = dir === null ? cwd : ShellGate.real(resolve(cwd, dir));
    const place = where && at.allows(where, 'write', 'shell') ? ShellGate.place(where, at) : null;
    const closed = where === null || (place ? place.closed : existsSync(join(where, '.git')));
    // 받아 오기: 인터넷이 드니 밖에서. 훅은 quietEnv가 끈다
    if (['fetch', 'ls-remote', 'clone'].includes(sub))
      return closed || ShellGate.calls(place)
        ? ask('저장소의 git 설정에 다른 프로그램이나 다른 주소가 적혀 있어요')
        : PLAIN;
    const { on } = await this.fence.state();
    if (on && place?.gitDir && where) {
      const words = dir === null ? given : given.toSpliced(given.indexOf('-C'), 2);
      return { how: 'fence', place, why: null, once: null, argv: ['git', ...words], cwd: where };
    }
    if (on && place?.odd) return ask('저장소의 git 폴더 모양이 달라 격리할 수 없어요');
    // 보기는 격리가 없어도 전처럼 (묻는 일이 되지 않게)
    if (GIT_READS.has(sub)) return PLAIN;
    if (on && closed) return ask('저장소의 git 폴더를 열 수 없어 격리 밖에서 돌아요');
    return this.fenced(place, 'run', at);
  }

  private async fenced(place: FencePlace | null, verb: string, at: Where): Promise<Decision> {
    const { on, why } = await this.fence.state();
    if (!on && this.os === 'win32') {
      const once = at.chat && place ? `${at.chat}\0${place.root}` : null;
      if (once && this.rooms.has(once)) return PLAIN;
      const again = once ? '. 허락하면 이 대화에서 이 폴더의 빌드 · 테스트는 다시 묻지 않아요' : '';
      return ask(`Windows에서는 격리 없이 돌아요${again}`, once);
    }
    if (!on) return ask(`격리가 꺼져 있어요: ${why ?? '까닭을 몰라요'}`);
    if (!place) return ask('집 폴더 전체는 격리할 수 없어요');
    if (verb === 'start' && this.os === 'linux')
      return ask('격리 안의 개발 서버는 브라우저로 열 수 없어 밖에서 돌아요');
    return { how: 'fence', place, why: null, once: null };
  }

  private static place(cwd: string, at: Where): FencePlace | null {
    return FencePlace.of(cwd, (dir) => at.allows(dir, 'write', 'shell'));
  }

  private static real(path: string): string | null {
    try {
      return realpathSync(path);
    } catch {
      return null;
    }
  }

  private static calls(place: FencePlace | null): boolean {
    const git = place?.gitDir;
    if (!git) return false;
    return ['config', 'config.worktree'].some((name) => {
      const at = join(git, name);
      return existsSync(at) && CALLS.test(readFileSync(at, 'utf8'));
    });
  }
}
