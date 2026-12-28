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
  | {
      readonly do: 'screen';
      readonly goal: string;
      readonly app: string | null;
      /** 브라우저로 처음 열 주소 */
      readonly url: string | null;
    }
  | { readonly do: 'send'; readonly to: string; readonly text: string; readonly app: string | null }
  /** past: 지난 세션을 찾아봐야 할 수 있는 일인가 */
  | { readonly do: 'big'; readonly past: boolean };

/** 말의 무게. hard: 모델에게 묻지 않고 Moda에게 · send: 보내기만 · light: 그 밖 */
export type Weight = 'hard' | 'send' | 'light';

// 빠른 모델의 답을 읽는 곳 (docs/허브.md 5e장, 2026-12-26). 모양이 틀리거나 책에 없는 명령이면 big이다: 틀리면 Moda에게 간다
// biome-ignore lint/complexity/noStaticOnlyClass: 빠른 길의 답을 읽는 한 곳
export class FastChoice {
  static readonly STEPS_MAX = 3;
  private static readonly TEXT_MAX = 600;
  private static readonly GOAL_MAX = 500;
  private static readonly TO_MAX = 40;
  private static readonly BIG: FastWay = { do: 'big', past: true };
  /** 되돌리기 어렵거나 비밀이 드는 일의 말. 넓게 잡는다: 걸리면 Moda가 할 뿐이다 */
  private static readonly HARD =
    /게시|올[려릴린]|업로드|지[워우울운]|삭제|없[애앨]|비[워우울]|결제|구매|주문|송금|이체|취소|해지|환불|탈퇴|로그인|가입|비밀번호|submit|post|upload|delete|remove|erase|pay|purchase|order|cancel|log ?in|sign ?(in|up)|password/i;
  private static readonly SEND = /보[내낼낸]|전송|발송|부[쳐칠]|답장|send/i;
  /** 하라는 말이 아니라 볼 것의 이름 ("주문 내역 보여줘" · "보낸 메일"). 무게를 잴 때 뺀다 */
  private static readonly THING =
    /(주문|결제|구매|송금|이체|취소|환불|로그인|가입|삭제|게시|업로드|전송|발송|답장|보낸|올린|지운)(된|한|했던)?\s*(내역|목록|기록|현황|상태|날짜|금액|메일함|메일|쪽지|메시지|글|거|것|건)(?![가-힣]*\s*(쓰|써|작성))/g;
  /** 글 하나 보내기에 딸린 다른 일 · 조건 · 돈 · 하지 말라는 말. 있으면 Moda가 생각한다 */
  private static readonly MORE =
    /파일|사진|첨부|이미지|그림|문서|캡처|링크|그리고|다음에|하고 나서|[하되오]면|매일|매주|마다|\d+\s*(시|분|일)|내일|이따|나중|예약|모두|전부|전원|단체|각각|지\s*마|말고|않|까\?|까요|\d\s*원|[만천백]\s*원|돈/;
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

  static weight(text: string): Weight {
    const does = text.replace(FastChoice.THING, ' ');
    if (FastChoice.HARD.test(does)) return 'hard';
    return FastChoice.SEND.test(does) ? 'send' : 'light';
  }

  static heavy(text: string): boolean {
    return FastChoice.weight(text) !== 'light';
  }

  /** 빠른 모델에게 보일 명령 */
  static offered(book: readonly PickLine[]): PickLine[] {
    return book.filter(
      (c) =>
        !FastChoice.BY_SCREEN.includes(c.name) &&
        (!c.hands.includes('shell') || FastChoice.SHELL.includes(c.name)),
    );
  }

  /** said: 사람이 지금 한 말 그대로. 보내기는 이 말에 있는 글자만 보낸다 */
  static read(text: string, book: readonly PickLine[], said: string): FastWay {
    const got = FastChoice.object(text);
    if (!got) return FastChoice.BIG;
    const way = got.text('do');
    if (way === 'big') return { do: 'big', past: got.field('past') !== false };
    if (way === 'send') return FastChoice.sending(got, said);
    // 보내라는 말인데 다른 길을 골랐다: 잘못 알아들은 것이다
    if (FastChoice.weight(said) !== 'light') return FastChoice.BIG;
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
      const url = got.optionalText('url');
      const web = url && /^https:\/\/[^\s"'\\]{4,300}$/.test(url) ? url : null;
      return { do: 'screen', goal, app: got.optionalText('app'), url: web };
    }
    return FastChoice.BIG;
  }

  /**
   * 글 하나 보내기. 받는 사람과 글이 사람의 말에 그대로 있고 딸린 일이 없을 때만 (모델이 지어낸 글은 보내지 않는다).
   * 보내기 직전의 확인 창은 앱이 띄운다
   */
  private static sending(got: Json, said: string): FastWay {
    const plain = (t: string) => t.replace(/\s+/g, ' ').trim();
    const [ask, to, text] = [said, got.text('to'), got.text('text')].map(plain) as [
      string,
      string,
      string,
    ];
    if (FastChoice.weight(said) !== 'send' || !to || !text) return FastChoice.BIG;
    if (to.length > FastChoice.TO_MAX || text.length > FastChoice.GOAL_MAX) return FastChoice.BIG;
    const at = ask.lastIndexOf(text);
    const rest = at < 0 ? '' : `${ask.slice(0, at)} ${ask.slice(at + text.length)}`;
    if (!rest.includes(to) || FastChoice.MORE.test(rest.replace(to, ' '))) return FastChoice.BIG;
    // 글이 돈 액수뿐이면 돈을 보내라는 말일 수 있다
    if (/^[\d,.\s만천백십]+원?$/.test(text)) return FastChoice.BIG;
    return { do: 'send', to, text, app: got.optionalText('app') };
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
