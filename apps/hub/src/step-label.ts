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

  /** 확인 창에 보일 목적 (desktop.do의 aim, G1) */
  static aim({ hand, verb, args }: Pick<ExactStepSpec, 'hand' | 'verb' | 'args'>): string | null {
    const aim = hand === 'desktop' && verb === 'do' ? args?.aim : null;
    return typeof aim === 'string' && aim.trim() ? aim.trim().slice(0, 120) : null;
  }

  static exact(step: Pick<ExactStepSpec, 'hand' | 'verb' | 'args'>): string {
    const args: Args = step.args ?? {};
    if (step.hand === 'files') return StepLabel.files(step.verb, args);
    if (step.hand === 'shell')
      return step.verb === 'run'
        ? StepLabel.cut(`${StepLabel.program(args.argv)} 실행`)
        : step.verb === 'start'
          ? StepLabel.cut(`${StepLabel.program(args.argv)} 띄우기`)
          : step.verb === 'peek'
            ? '도는 명령 보기'
            : step.verb === 'stop'
              ? '도는 명령 끄기'
              : step.verb === 'shot'
                ? StepLabel.cut(`화면 찍기 · ${String(args.path ?? '/')}`)
                : step.verb === 'page'
                  ? StepLabel.cut(
                      `개발 화면 ${args.path ? `열기 · ${String(args.path)}` : '누르기'}`,
                    )
                  : step.verb === 'problems'
                    ? args.again === true
                      ? '고친 뒤 다시 눌러 보기'
                      : '찾은 문제 보기'
                    : `shell.${step.verb}`;
    if (step.hand === 'desktop') return StepLabel.desktop(step.verb, args);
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
      case 'upload':
        return StepLabel.cut(name ? `${name}에 파일 넣기` : '파일 넣기');
      case 'download':
        return StepLabel.cut(name ? `${name} 눌러 내려받기` : '내려받기');
      case 'key':
        return typeof args.key === 'string' ? StepLabel.cut(`${args.key} 키`) : '키 누르기';
      default:
        return `browser.${step.verb}`;
    }
  }

  /** 데스크톱 손 (H4): 앱 이름 · 대상 이름만 (쓴 글 · 고른 값은 넣지 않는다) */
  private static desktop(verb: string, args: Args): string {
    const name = StepLabel.target(args);
    const typed = StepLabel.target({ name: args.name });
    const label: Record<string, string> = {
      // 브라우저로 사이트를 열면 호스트만 (H4f)
      open: `${StepLabel.host(args.url) ?? (typeof args.app === 'string' ? args.app.trim().slice(0, 40) : '앱')} 열기`,
      do: typeof args.goal === 'string' ? args.goal : '화면 보며 하기',
      // 배운 읽기 API (8o장): 넣는 값은 보이지 않는다
      'site.learn': '사이트의 읽기 API 배우기',
      'site.call': typeof args.api === 'string' ? `${args.api.slice(0, 40)} 읽기` : '배운 API 보기',
      'site.teach':
        args.step === 'save'
          ? `아이콘 이름 '${String(args.name).slice(0, 30)}' 저장`
          : '아이콘 보기',
      point:
        typeof args.on === 'string' && args.on ? `'${args.on.slice(0, 40)}' 누르기` : '화면 누르기',
      windows: '창 보기',
      window: typeof args.index === 'number' ? `${args.index + 1}번 창으로` : '창 바꾸기',
      tabs: '탭 보기',
      // 탭의 이름은 싣지 않는다 (사람이 보던 페이지의 제목이다)
      tab: '탭 바꾸기',
      tree: '화면 읽기',
      read: '화면 읽기',
      shot: '화면 찍기',
      scroll: '내리기',
      press: name ? `${name} 누르기` : '고른 것 누르기',
      // 쓰는 글(text)은 싣지 않는다: 이름만
      type: typed ? `${typed} 칸에 쓰기` : '글 쓰기',
      select: name ? `${name} 고르기` : '목록에서 고르기',
      key: typeof args.key === 'string' ? `${args.key} 키` : '키 누르기',
    };
    return StepLabel.cut(label[verb] ?? `desktop.${verb}`);
  }

  /** 파일 손: 파일 이름만 (내용 · 찾는 글은 넣지 않는다) */
  private static files(verb: string, args: Args): string {
    const name = StepLabel.base(
      verb === 'move' ? args.from : verb === 'receive' ? args.to : args.path,
    );
    const label: Record<string, string> = {
      list: `${name} 보기`,
      stat: `${name} 확인`,
      read: `${name} 읽기`,
      find: `${name}에서 찾기`,
      write: `${name} 쓰기`,
      mkdir: `${name} 폴더 만들기`,
      move: `${name} 옮기기`,
      send: `${name} 서버로 올리기`,
      receive: `${name}로 받기`,
    };
    return StepLabel.cut(label[verb] ?? `files.${verb}`);
  }

  private static base(path: unknown): string {
    if (typeof path !== 'string' || !path.trim()) return '파일';
    const last = path.replace(/\\/g, '/').replace(/\/+$/, '').split('/').at(-1);
    return last ? `'${last.slice(0, 40)}'` : '파일';
  }

  /** 셸: 프로그램 이름과 git이면 그 하위 명령까지 (인자는 넣지 않는다) */
  private static program(argv: unknown): string {
    if (!Array.isArray(argv) || typeof argv[0] !== 'string') return '명령';
    const name = (argv[0].replace(/\\/g, '/').split('/').at(-1) ?? '').replace(
      /\.(exe|cmd|bat)$/i,
      '',
    );
    const sub =
      name === 'git' && typeof argv[1] === 'string' && /^[a-z-]+$/.test(argv[1])
        ? ` ${argv[1]}`
        : '';
    return `${name.slice(0, 30)}${sub}` || '명령';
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
