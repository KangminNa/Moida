import type { Tool } from '@moida/transcript';
import type { Place } from './handoff-place';

/** 앱 확인 창에 보일 것 */
export interface HandoffQuestion {
  readonly title: string;
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  /** "오늘은 묻지 않기"를 보일까 */
  readonly today: boolean;
}

/** today: 진행하고 오늘은 이 폴더에서 묻지 않는다 */
export type HandoffAnswer = 'once' | 'today' | 'no' | 'timeout';

export interface ConsentParts {
  readonly ask: (q: HandoffQuestion, ms: number) => Promise<HandoffAnswer>;
  /** Moda가 이 컴퓨터에서 일하는 중인가. 그때 온 부탁은 Moda가 도구를 띄워 한 것일 수 있어 늘 묻는다 */
  readonly busy: () => boolean;
  readonly now?: () => Date;
}

/**
 * 맡기기 전에 그 컴퓨터 앞의 사람에게 묻는다 (A2): 사람의 AI가 웹 · 파일에서 읽은 글에 속아 맡길 수 있어서다.
 * "오늘은 묻지 않기"는 도구 × 폴더 × 자리에만, 그날만, 메모리에만 둔다
 */
export class HandoffConsent {
  static readonly WAIT_MS = 120_000;
  private readonly open = new Map<string, string>();

  constructor(private readonly parts: ConsentParts) {}

  async ask(tool: Tool, place: Place, message: string): Promise<'yes' | 'no' | 'timeout'> {
    const key = `${tool}\0${place.where}\0${place.folder}`;
    const day = (this.parts.now?.() ?? new Date()).toDateString();
    const quiet = place.folder !== null;
    if (quiet && this.open.get(key) === day && !this.parts.busy()) return 'yes';
    const said = await this.parts.ask(
      {
        title: `${tool === 'codex' ? 'Codex' : 'Claude Code'}가 Moda에게 맡기려고 해요`,
        fields: HandoffConsent.fields(place, message),
        today: quiet,
      },
      HandoffConsent.WAIT_MS,
    );
    if (said === 'today' && quiet) this.open.set(key, day);
    return said === 'once' || said === 'today' ? 'yes' : said;
  }

  clear(): void {
    this.open.clear();
  }

  private static fields({ where, folder, dirty }: Place, message: string) {
    const spot = {
      copy: '저장소 사본의 새 브랜치',
      here: '이 폴더에서 바로',
      none: '폴더 없이',
    }[where];
    return [
      // 줄이지 않는다: 뒤에 숨은 말을 모르고 허락하지 않게 (화면은 칸 안에서 스크롤)
      { label: '일', value: message },
      ...(folder ? [{ label: '폴더', value: folder }] : []),
      { label: '자리', value: spot },
      ...(dirty > 0
        ? [{ label: '주의', value: `커밋하지 않은 파일 ${dirty}개는 사본에 없어요` }]
        : []),
    ];
  }
}
