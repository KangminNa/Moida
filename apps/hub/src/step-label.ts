import type { ExactStepSpec, StepSpec } from './script';

// 단계를 사람이 읽는 한 줄로 (허브 앱 화면의 단계 목록 · 확인 창, docs/허브.md 8d장).
// 쓰는 글(type의 text) · 값(select의 value)은 넣지 않는다: 비밀 칸이 아니어도 화면 밖으로 내지 않는다 (원칙 8)

const MAX = 80;

type Args = Readonly<Record<string, unknown>>;

// biome-ignore lint/complexity/noStaticOnlyClass: 단계 이름 규칙 한 곳. RunBoard · ScriptRun의 확인이 함께 쓴다
export class StepLabel {
  static of(step: StepSpec): string {
    return step.kind === 'intent' ? StepLabel.cut(step.text) : StepLabel.exact(step);
  }

  static exact(step: Pick<ExactStepSpec, 'hand' | 'verb' | 'args'>): string {
    const args: Args = step.args ?? {};
    if (step.hand !== 'browser') return `${step.hand}.${step.verb}`;
    const name = StepLabel.target(args);
    switch (step.verb) {
      case 'open':
        return StepLabel.cut(`${StepLabel.host(args.url) ?? '주소'} 열기`);
      case 'tree':
      case 'read':
        return '화면 읽기';
      case 'shot':
        return '화면 찍기';
      case 'tabs':
        return '탭 보기';
      case 'tab':
        return typeof args.index === 'number' ? `${args.index + 1}번 탭으로` : '탭 바꾸기';
      case 'back':
        return '뒤로';
      case 'scroll':
        return '내리기';
      case 'press':
        return StepLabel.cut(name ? `${name} 누르기` : '고른 것 누르기');
      case 'type':
        return StepLabel.cut(name ? `${name} 칸에 쓰기` : '칸에 쓰기');
      case 'select':
        return StepLabel.cut(name ? `${name} 고르기` : '목록에서 고르기');
      case 'key':
        return typeof args.key === 'string' ? StepLabel.cut(`${args.key} 키`) : '키 누르기';
      default:
        return `browser.${step.verb}`;
    }
  }

  /** 대상의 이름 (role+name · text). ref만 있으면 이름이 없다 */
  private static target(args: Args): string | null {
    const name = typeof args.name === 'string' ? args.name : args.text;
    return typeof name === 'string' && name.trim() ? `'${name.trim().slice(0, 40)}'` : null;
  }

  private static host(url: unknown): string | null {
    if (typeof url !== 'string') return null;
    try {
      return new URL(url).host || null;
    } catch {
      return null;
    }
  }

  private static cut(text: string): string {
    const one = text.replace(/\s+/g, ' ').trim();
    return one.length > MAX ? `${one.slice(0, MAX - 1)}…` : one;
  }
}
