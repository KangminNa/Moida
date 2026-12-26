import type { PickLine } from './hub-pick-calls';
import { Json } from './json';

/** 부를 명령 하나와 값 */
export interface FastStep {
  readonly name: string;
  readonly args: object;
}

/** 빠른 모델이 고른 길. big이면 Moda가 한다 */
export type FastWay =
  | { readonly do: 'answer'; readonly text: string }
  | { readonly do: 'run'; readonly steps: readonly FastStep[]; readonly read: boolean }
  | { readonly do: 'screen'; readonly goal: string; readonly app: string | null }
  | { readonly do: 'big' };

// 빠른 모델의 답을 읽는 곳 (docs/허브.md 5e장, 2026-12-26). 모양이 틀리거나 책에 없는 명령이면 big이다: 틀리면 Moda에게 간다
// biome-ignore lint/complexity/noStaticOnlyClass: 빠른 길의 답을 읽는 한 곳
export class FastChoice {
  static readonly STEPS_MAX = 3;
  private static readonly TEXT_MAX = 600;
  private static readonly GOAL_MAX = 500;
  private static readonly BIG: FastWay = { do: 'big' };
  /** 되돌리기 어렵거나 비밀이 드는 일의 말. 넓게 잡는다: 걸리면 Moda가 할 뿐이다 */
  private static readonly HEAVY =
    /보[내낼낸]|전송|발송|부[쳐칠]|답장|게시|올[려릴린]|업로드|지[워우울운]|삭제|없[애앨]|비[워우울]|결제|구매|주문|송금|이체|로그인|가입|비밀번호|send|submit|post|upload|delete|remove|erase|pay|purchase|order|log ?in|sign ?(in|up)|password/i;
  /** 셸은 보기만 하는 명령까지. 나머지는 Moda가 무엇이 바뀌는지 생각하고 부른다 */
  private static readonly SHELL: readonly string[] = [
    'git_status',
    'git_log',
    'git_diff',
    'git_branch',
    'git_show',
    'code_search',
    'program_version',
    'program_where',
    'program_where_win',
  ];
  /** 화면을 보며 하는 일은 screen으로만 고른다 */
  private static readonly BY_SCREEN: readonly string[] = ['web_do', 'app_do'];

  static heavy(text: string): boolean {
    return FastChoice.HEAVY.test(text);
  }

  /** 빠른 모델에게 보일 명령 */
  static offered(book: readonly PickLine[]): PickLine[] {
    return book.filter(
      (c) =>
        !FastChoice.BY_SCREEN.includes(c.name) &&
        (!c.hands.includes('shell') || FastChoice.SHELL.includes(c.name)),
    );
  }

  static read(text: string, book: readonly PickLine[]): FastWay {
    const got = FastChoice.object(text);
    if (!got) return FastChoice.BIG;
    const way = got.text('do');
    if (way === 'answer') {
      const say = got.text('text').trim();
      return say && say.length <= FastChoice.TEXT_MAX
        ? { do: 'answer', text: say }
        : FastChoice.BIG;
    }
    if (way === 'run') {
      const steps = got
        .list('steps')
        .map((s) => ({ name: s.text('name'), args: FastChoice.args(s.field('args')) }));
      const known = steps.every((s) => book.some((c) => c.name === s.name));
      if (steps.length === 0 || steps.length > FastChoice.STEPS_MAX || !known)
        return FastChoice.BIG;
      // 누를 이름 · 넣을 글에 무거운 말이 있으면 맡지 않는다 ("보내기" 누르기)
      if (steps.some((s) => FastChoice.heavy(FastChoice.pressed(s)))) return FastChoice.BIG;
      return { do: 'run', steps, read: got.flag('read') };
    }
    if (way === 'screen') {
      const goal = got.text('goal').trim();
      if (!goal || goal.length > FastChoice.GOAL_MAX || FastChoice.heavy(goal))
        return FastChoice.BIG;
      return { do: 'screen', goal, app: got.optionalText('app') };
    }
    return FastChoice.BIG;
  }

  /** 결과를 읽고 쓴 답 {"say": "..."}. 답하지 못했으면 null */
  static said(text: string): string | null {
    const say = FastChoice.object(text)?.text('say').trim() ?? '';
    return say && say.length <= FastChoice.TEXT_MAX ? say : null;
  }

  private static pressed(step: FastStep): string {
    return step.name === 'app_press' ? Json.of(step.args).text('target') : '';
  }

  private static args(raw: unknown): object {
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  }

  /** 앞뒤에 다른 글이 붙어도 JSON 객체 하나를 찾는다 */
  private static object(text: string): Json | null {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    return start < 0 || end <= start ? null : Json.parse(text.slice(start, end + 1));
  }
}
