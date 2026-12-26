import type { Confirm } from '../hands';
import type { Fencing } from '../shell/fence';
import { FencePlace, within } from '../shell/fence-place';
import { devFetches } from '../shell/shell-fetch';
import { ShellPolicy } from '../shell/shell-policy';
import type { Wrap } from './check-command';

export interface CheckRun {
  readonly argv: readonly string[];
  /** 사본 폴더와 그 원본 */
  readonly cwd: string;
  readonly source: string;
  readonly prepare: boolean;
}

// 후보의 테스트도 격리 안에서 (docs/허브.md 5u · 8f-2장). 명령은 사람이 정했지만 도는 코드는 Moda가 고친 것이다.
// 패키지를 까는 준비와 격리가 꺼진 컴퓨터에서는 그 컴퓨터의 사람에게 묻는다.
// 후보마다 같은 명령이 도므로 한 번 허락하면 앱을 끌 때까지 그 저장소의 그 명령은 다시 묻지 않는다
export class CheckFence {
  private readonly allowed = new Set<string>();

  constructor(
    private readonly fence: Fencing,
    private readonly confirm: () => Confirm,
  ) {}

  /** 감싸는 함수, 밖에서 돌려도 되면 null. 돌리지 않으면 까닭 글 */
  async pass({ argv, cwd, source, prepare }: CheckRun): Promise<Wrap | null | string> {
    const { on, why } = await this.fence.state();
    const net = prepare && devFetches(ShellPolicy.program(argv), argv.slice(1)) === 'net';
    const place = on && !net ? FencePlace.of(cwd, (dir) => within(dir, cwd)) : null;
    if (place) return (args, env) => this.fence.wrap(args, cwd, env, place);
    const line = ShellPolicy.line(argv);
    const key = `${source}\0${line}`;
    if (this.allowed.has(key)) return null;
    const reason = net
      ? '인터넷이 필요해 격리 밖에서 돌아요'
      : `격리가 꺼져 있어요: ${why ?? '폴더를 격리할 수 없어요'}`;
    const answer = await this.confirm().ask({
      hand: 'shell',
      verb: 'run',
      what: `테스트 명령 실행: ${line.slice(0, 160)}`,
      detail: {
        title: '테스트 명령 실행',
        fields: [
          { label: '명령', value: ShellPolicy.visible(line) },
          { label: '묻는 까닭', value: reason },
        ],
      },
      target: source,
      goal: '후보마다 같은 테스트를 돌려 견줘요',
    });
    if (answer !== true)
      return answer === 'timeout'
        ? '그 컴퓨터에서 시간 안에 확인하지 않았어요'
        : '그 컴퓨터에서 거절했어요';
    this.allowed.add(key);
    return null;
  }
}
