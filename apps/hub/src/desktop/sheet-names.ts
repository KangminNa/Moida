import type { RoutineStep } from '../routine-book';
import type { PilotAct } from './pilot-answer';

// 정답지에 사람 이름과 보낸 글을 남기지 않는다 (docs/허브.md 5m-2장). 받는 사람 · 글은 빈칸으로 바꾸고,
// 보내는 일에서 누른 곳은 화면 말(검색 · 입력 · 단추 …)만으로 된 이름일 때만 남긴다: 잘못 누른 다른 사람의 이름도 남지 않게

export const TO = '[받는 사람]';
export const TEXT = '[글]';

const NAME_MAX = 80;
/** 화면을 부르는 말. 이것만으로 된 이름은 사람 이름이 아니다 */
const SCREEN =
  /메신저|메시지|메세지|메일|검색|찾기|친구|채팅|대화|상대|이름|목록|결과|입력|전송|보내기|쓰기|작성|새로운|새|글|확인|닫기|열기|취소|메뉴|탭|화면|아이콘|버튼|단추|칸|창|방|줄|위|아래|왼쪽|오른쪽|첫|번째|받는|사람|제목|본문|내용|참조|돋보기|\b(search|find|chats?|messages?|messaging|new|compose|write|send|input|box|field|friends?|people|menu|tab|close|ok|open|cancel|list|results?|mail|dm|direct|to|subject|body|button|icon|text|type|a|the)\b/gi;
const PARTICLE = /(으로|에서|에게|에|의|을|를|은|는|이|가|와|과|로|할|한|\d)/g;

export class SheetNames {
  private readonly to: readonly string[];

  constructor(
    did: readonly { readonly act: PilotAct }[],
    private readonly sent: { readonly to: string; readonly text: string } | null,
    /** 보내는 일인가. 아니면 이름을 그대로 둔다 */
    private readonly sends: boolean,
  ) {
    const typed = did.flatMap(({ act }) => (act.kind === 'type' ? [act.text.trim()] : []));
    // 받는 사람을 찾으려고 친 글도 받는 사람이다 ("민준" → 김민준)
    const about = typed.filter((t) => sent && this.isTo(t));
    this.to = [...(sent?.to ? [sent.to] : []), ...about].sort((a, b) => b.length - a.length);
  }

  steps(did: readonly (readonly [PilotAct, string])[]): RoutineStep[] {
    const out: RoutineStep[] = [];
    for (const [act, name] of did) {
      const step = this.step(act, name, out);
      if (step && JSON.stringify(step) !== JSON.stringify(out.at(-1))) out.push(step);
    }
    return out;
  }

  /** 한 동작 → 정답지의 한 칸. 이름을 남길 수 없으면 null */
  step(act: PilotAct, name: string, before: readonly RoutineStep[] = []): RoutineStep | null {
    switch (act.kind) {
      case 'press':
      case 'click': {
        const on = this.label(name) ?? this.label(act.on);
        if (!on) return null;
        if (act.kind !== 'press') return { press: on };
        const from = this.label(act.from ?? '');
        return { press: on, ...(act.row ? { row: true } : {}), ...(from ? { from } : {}) };
      }
      case 'double': {
        // 보내는 일에서 두 번 누르는 것은 받는 사람의 줄이다
        const on = this.sends ? TO : this.label(act.on);
        return on ? { double: on } : null;
      }
      case 'right':
      case 'file': {
        const on = this.label(act.on);
        if (!on) return null;
        return act.kind === 'file' ? { file: on } : { right: on };
      }
      case 'drag': {
        const [drag, to] = [this.label(act.on), this.label(act.to)];
        return drag && to ? { drag, to } : null;
      }
      case 'type': {
        if (this.isText(act.text)) return { type: TEXT };
        if (this.isTo(act.text.trim())) return { type: TO };
        // 글로 보는 길은 칸의 이름을 안다. 화면을 보는 길은 앞에 누른 것이 그 칸이다
        const field = before.findLast((s) => 'press' in s);
        return { type: this.label(name) ?? (field && 'press' in field ? field.press : '') };
      }
      case 'key':
        return act.key.length > 1 ? { key: act.key, why: this.label(act.why) ?? '' } : null;
      case 'send':
        return { send: act.at ? 'button' : 'enter' };
      default:
        return null;
    }
  }

  private label(raw: string): string | null {
    let on = raw.trim();
    if (!on || on.length > NAME_MAX) return null;
    if (!this.sends) return on;
    for (const name of this.to) on = on.replaceAll(name, TO);
    const rest = on.replaceAll(TO, '').replace(SCREEN, '').replace(PARTICLE, '');
    if (/[\p{L}\p{N}]/u.test(rest)) return null;
    // "[받는 사람] 대화창"처럼 섞인 것도 그 사람을 누른 것이다
    return on.includes(TO) ? TO : on;
  }

  private isTo(typed: string): boolean {
    const to = this.sent?.to.trim();
    return !!to && typed.length > 1 && (to.includes(typed) || typed.includes(to));
  }

  private isText(typed: string): boolean {
    const text = this.sent?.text.trim();
    return !!text && !!typed.trim() && text.includes(typed.trim());
  }
}
