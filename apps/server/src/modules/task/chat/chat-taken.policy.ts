import { ChatHistory } from './chat-history.policy';

/** 이어받은 회차 하나 */
export type TakenTurn = { readonly n: number; readonly ask: string; readonly answer: string };
/** 이어받은 원본 하나와 그 회차까지의 회차들 (오래된 것부터) */
export type TakenPart = {
  /** 누구의 세션인가. 혼자 쓰면 null */
  readonly person: string | null;
  readonly title: string;
  readonly turn: number;
  /** 더 읽을 도구와 id (chat_read chat_id=… · session_read session_id=…) */
  readonly read: string;
  readonly turns: readonly TakenTurn[];
};
type Line = Record<string, string>;
/** 더 실을 수 있는 회차 수: 말 · 답을 다 싣는 것과 제목만 */
export type TakenRoom = { full: number; titles: number };

// 이어받은 앞 이야기 (O5c 2026-12-23, docs/팀.md 8장). 새 대화의 앞 회차와 이어진 것처럼 마지막 4회차만 다 싣고 그 앞은 제목만 싣는다.
// 다른 사람의 말은 관리자의 말(owner)이 아니라 taken-owner로 실어서 AI가 지시로 읽지 않게 한다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳
export class ChatTaken {
  /** 거슬러 올라가는 원본 수 */
  static readonly DEPTH = 5;

  /** 대화 자기의 앞 회차가 쓰고 남은 자리 */
  static roomOf(own: readonly Line[]): TakenRoom {
    const count = (from: string) => own.filter((line) => line.from === from).length;
    const past = own.some((line) => line.from === 'more');
    return {
      full: Math.max(0, ChatHistory.FULL - count('owner')),
      titles: past ? 0 : Math.max(0, ChatHistory.TITLES - count('title')),
    };
  }

  /** parts는 가까운 원본부터. 먼 것 → 가까운 것 → 자기 회차의 차례로 잇는다 */
  static merge(own: readonly Line[], parts: readonly TakenPart[]): Line[] {
    const room = ChatTaken.roomOf(own);
    const blocks = parts.map((part) => ChatTaken.block(part, room));
    return [...blocks.reverse().flat(), ...own];
  }

  private static block(part: TakenPart, room: TakenRoom): Line[] {
    const full = room.full > 0 ? part.turns.slice(-room.full) : [];
    const rest = part.turns.slice(0, part.turns.length - full.length);
    const titles = room.titles > 0 ? rest.slice(-room.titles) : [];
    room.full -= full.length;
    room.titles -= titles.length;
    const who = part.person ?? '앞 사람';
    const whose = part.person === null ? '' : `${part.person}의 `;
    return [
      {
        from: 'taken',
        text: `${whose}세션 「${part.title}」을 ${part.turn}회차까지 이어받음. 1~${part.turn}회차는 ${part.read}로 읽음`,
      },
      ...titles.map((t) => ({
        from: 'taken-title',
        text: `${t.n}회차 · ${ChatHistory.firstLine(t.ask, ChatHistory.TITLE_MAX)}`,
      })),
      ...full.flatMap((t) => [
        { from: 'taken-owner', text: `${who}: ${ChatHistory.cut(t.ask)}` },
        { from: 'taken-agent', text: ChatHistory.cut(t.answer) },
      ]),
    ];
  }
}
