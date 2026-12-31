import type { PageAct, PageSpot } from './page-answer';
import { callName, findNamed, type PageWant } from './page-find';
import type { PageView } from './page-view';

// 이어서 할 동작을 사람의 말로 (docs/허브.md 8n-5장). 이 컴퓨터의 앱 화면에만 보인다: 쓸 글이 들어 있어
// 스크립트의 사건 · 기록 · 서버로는 보내지 않는다

export type PlanState = 'done' | 'now' | 'next' | 'fail';
export interface PlanStep {
  readonly label: string;
  readonly state: PlanState;
}

const NAME_MAX = 40;
/** 이 이름의 칸에 쓸 글은 화면에도 보이지 않는다 */
const SECRET =
  /비밀번호|패스워드|비번|인증\s*번호|보안\s*(번호|코드)|카드|계좌|주민|\b(password|passcode|otp|cvc|cvv|pin)\b/i;
const NAMELESS = '이름 없는 것';

export class PagePlan {
  private at = 0;
  private failed = false;
  private readonly labels: readonly string[];

  constructor(
    view: PageView,
    acts: readonly PageAct[],
    private readonly show: (steps: readonly PlanStep[]) => void,
  ) {
    this.labels = acts.map((act) => PagePlan.label(view, act));
    this.tell();
  }

  /** 하나를 했다 */
  done(): void {
    this.at += 1;
    this.tell();
  }

  /** 지금 것을 못 했다: 뒤의 것은 하지 않는다 */
  fail(): void {
    this.failed = true;
    this.tell();
  }

  private tell(): void {
    const now = this.failed ? 'fail' : 'now';
    this.show(
      this.labels.map((label, i) => ({
        label,
        state: i < this.at ? 'done' : i === this.at ? now : 'next',
      })),
    );
  }

  private static label(view: PageView, act: PageAct): string {
    const name = (at: PageSpot, want?: PageWant) => PagePlan.name(view, at, want);
    switch (act.kind) {
      case 'press':
        return `${name(act.at)} 누르기`;
      case 'double':
        return `${name(act.at)} 두 번 누르기`;
      case 'right':
        return `${name(act.at)} 오른쪽 클릭`;
      case 'drag':
        return `${name(act.at)} → ${name(act.to)} 끌어서 옮기기`;
      case 'file':
        return `${name(act.at)}에 파일 넣기`;
      case 'choose':
        return `${name(act.at, 'select')}에서 ${cut(act.text)} 고르기`;
      case 'fill': {
        const field = name(act.at, 'field');
        const hide = SECRET.test(field) || PagePlan.secret(view, act.at);
        return act.text && !hide
          ? `${field}에 ${cut(act.text)} 쓰기`
          : `${field}${act.text ? '에 글 쓰기' : ' 비우기'}`;
      }
      case 'type':
        return `글 ${act.text.length}자 치기`;
      case 'scroll':
        return act.find ? `"${cut(act.find)}" 나올 때까지 내리기` : '목록 굴리기';
      case 'find':
        return `"${cut(act.text)}" 확인`;
      case 'key':
        return `${act.key} 키`;
      case 'wait':
        return '기다리기';
      case 'dialog':
        return `확인 창에서 ${act.ok ? '확인' : '취소'}`;
    }
  }

  private static name({ page }: PageView, at: PageSpot, want: PageWant = 'press'): string {
    if (typeof at === 'string') return cut(at);
    const item = page?.items.get(at);
    const fallback = want === 'press' ? NAMELESS : '이름 없는 칸';
    return (item && cut(callName(page, item))) || fallback;
  }

  private static secret({ page }: PageView, at: PageSpot): boolean {
    if (typeof at === 'number') return page?.items.get(at)?.secret === true;
    return !!page && findNamed(page, at, 'field').some((item) => item.secret);
  }
}

function cut(text: string): string {
  const said = text.replace(/\s+/g, ' ').trim();
  return said.length > NAME_MAX ? `${said.slice(0, NAME_MAX)}…` : said;
}
