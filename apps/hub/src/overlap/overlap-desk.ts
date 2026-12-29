import type { Envelope } from '../protocol';
import { OverlapNotes } from './overlap-notes';

/** 서버가 찾은, 내 세션과 같은 파일을 고친 다른 세션 (direct.overlap) */
export interface Found {
  /** 두 세션의 짝마다 하나 */
  readonly id: string;
  /** 내 세션: 직접 연 세션이면 session, Moda의 작업이면 chatId */
  readonly mine: { readonly session: string | null; readonly chatId: string | null };
  readonly other: {
    /** 주인의 이름. 내 다른 세션이면 null */
    readonly name: string | null;
    readonly tool: 'claude_code' | 'codex' | 'moda';
    readonly computer: string;
    readonly working: boolean;
  };
  /** folder: 같은 폴더에서 함께 고치는 중 · copy: 다른 사본이나 다른 컴퓨터 */
  readonly kind: 'folder' | 'copy';
  /** 저장소 안의 경로 */
  readonly files: readonly string[];
  readonly at: string;
}

/** 앱 화면의 한 건 */
export interface OverlapItem {
  readonly id: string;
  readonly session: string | null;
  readonly chatId: string | null;
  /** 바뀐 파일 줄에 붙일 짧은 말 ("지은도 고치는 중", "다른 Moda 작업도 고쳤어요") */
  readonly who: string;
  readonly title: string;
  readonly computer: string;
  readonly risk: string;
  readonly files: readonly string[];
  readonly at: string;
  /** 사람이 알겠어요를 눌렀다: 카드만 치운다 */
  readonly seen: boolean;
  /** 내 AI에게도 알렸다 */
  readonly told: boolean;
}

export interface OverlapView {
  readonly items: readonly OverlapItem[];
}

const TOOL = { claude_code: 'Claude Code', codex: 'Codex', moda: 'Moda' } as const;
const RISK = {
  folder: '서로 덮어쓸 수 있어요',
  copy: '합칠 때 충돌할 수 있어요',
} as const;

export interface OverlapDeskParts {
  readonly show: (view: OverlapView) => void;
  /** O.D의 말풍선으로 한 번 */
  readonly tell: (key: string, said: { title: string; doing: string }) => void;
  /** 저장소 안의 경로를 그 대화의 폴더에서의 경로로 */
  readonly within: (chatId: string, path: string) => string;
  /** 앱 안의 Moda에게: 그 대화의 AI가 읽을 글 */
  readonly mail: (chatId: string, text: string) => void;
}

// 서버가 알린 겹친 세션 (docs/허브.md 5p-6). 막거나 잠그지 않고 알리기만 한다. 짝마다 O.D는 한 번만 말하고 그 뒤는 화면의 수만 바뀐다.
// 내 AI에게도 사실을 한 번 알린다 (OverlapNotes): 직접 연 세션은 훅이 물을 때, Moda는 바로
export class OverlapDesk {
  /** 말한 짝 · 닫은 짝을 기억하는 수 */
  private static readonly KNOWN = 500;
  private items: readonly Found[] = [];
  private readonly told = new Set<string>();
  private readonly seen = new Set<string>();
  private readonly notes = new OverlapNotes();

  constructor(private readonly parts: OverlapDeskParts) {}

  /** 여기서 맡는 메시지면 true */
  take(msg: Envelope): boolean {
    if (msg.type !== 'direct.overlap') return false;
    this.items = msg.data.items as readonly Found[];
    for (const chatId of new Set(this.items.flatMap((f) => f.mine.chatId ?? []))) {
      const mine = this.items.filter((f) => f.mine.chatId === chatId);
      const text = this.notes.text(
        chatId,
        mine.map((f) => ({ ...f, files: f.files.map((p) => this.parts.within(chatId, p)) })),
      );
      if (text) this.parts.mail(chatId, text);
    }
    this.show();
    for (const f of this.items) {
      if (this.told.has(f.id)) continue;
      OverlapDesk.keep(this.told, f.id);
      const title = `${f.other.computer} · ${RISK[f.kind]}`;
      this.parts.tell(`overlap:${f.id}`, { title, doing: OverlapDesk.title(f) });
    }
    return true;
  }

  /** 연결이 끊겼거나 로그아웃했다. 다시 붙으면 서버가 지금 것을 보낸다 */
  clear(): void {
    if (this.items.length === 0) return;
    this.items = [];
    this.show();
  }

  /** 직접 연 세션의 AI(하위 에이전트면 그 표시도)가 아직 모르는 것. 없으면 '' */
  note(session: string, agent: string): string {
    const mine = this.items.filter((f) => f.mine.session === session);
    if (mine.length === 0) return '';
    const text = this.notes.text(`${session}\0${agent}`, mine);
    if (text) this.show();
    return text;
  }

  /** 알겠어요 */
  ok(id: string): void {
    OverlapDesk.keep(this.seen, id);
    this.show();
  }

  private show(): void {
    this.parts.show({
      items: this.items.map((f) => {
        const { chatId, session } = f.mine;
        return {
          id: f.id,
          session,
          chatId,
          who: `${f.other.name ?? OverlapDesk.own(f)}도 ${f.other.working ? '고치는 중' : '고쳤어요'}`,
          title: OverlapDesk.title(f),
          computer: f.other.computer,
          risk: RISK[f.kind],
          files: chatId ? f.files.map((p) => this.parts.within(chatId, p)) : f.files,
          at: f.at,
          seen: this.seen.has(f.id),
          told: this.notes.knows(f.id),
        };
      }),
    });
  }

  private static title(f: Found): string {
    const { name, tool, working } = f.other;
    const who = name ? `${name}의 ${TOOL[tool]}` : OverlapDesk.own(f);
    const first = f.files[0]?.split('/').at(-1) ?? '';
    const files = f.files.length > 1 ? `${first} 외 ${f.files.length - 1}개` : first;
    return `${who}도 ${files} 파일을 ${working ? '고치고 있어요' : '고쳤어요'}`;
  }

  /** 내 다른 세션 */
  private static own({ other }: Found): string {
    return other.tool === 'moda' ? '다른 Moda 작업' : `직접 연 ${TOOL[other.tool]}`;
  }

  private static keep(set: Set<string>, id: string): void {
    set.add(id);
    for (const old of set) {
      if (set.size <= OverlapDesk.KNOWN) return;
      set.delete(old);
    }
  }
}
