import { HintText } from '../share/hint-text';
import type { Found } from './overlap-desk';

const TOOL = { claude_code: 'Claude Code', codex: 'Codex', moda: 'Moda' } as const;
const RISK = {
  folder:
    '같은 폴더에서 함께 일하고 있어 서로 덮어쓸 수 있습니다. 이 세션이 읽은 뒤에 바뀌었을 수 있습니다.',
  copy: '서로 다른 사본이나 컴퓨터라 합칠 때 충돌할 수 있습니다.',
} as const;

// 겹친 파일을 AI에게 알리는 글 (docs/허브.md 5p-6). 사실만 적는다: 시키는 말로 쓰면 AI가 끼어든 지시로 볼 수 있다.
// 짝마다 한 번만 말하고, 새 파일이 겹치거나 같은 폴더가 되면 한 번 더 말한다. 이름 · 컴퓨터 · 경로는 남이 정한 글이라 다듬어 싣는다
export class OverlapNotes {
  /** 한 번에 말하는 짝. 나머지는 다음에 */
  static readonly PAIRS = 5;
  private static readonly FILES = 5;
  private static readonly KNOWN = 1_000;
  /** 읽는 AI + 짝 → 말한 것 */
  private readonly told = new Map<string, { kind: Found['kind']; files: Set<string> }>();
  /** 누구에게든 말한 짝 */
  private readonly pairs = new Set<string>();

  /** 이 AI가 아직 모르는 것만 글로. 없으면 '' */
  text(reader: string, found: readonly Found[]): string {
    const news = found
      .filter((f) => this.isNew(this.told.get(OverlapNotes.key(reader, f)), f))
      .slice(0, OverlapNotes.PAIRS);
    if (news.length === 0) return '';
    for (const f of news) this.keep(OverlapNotes.key(reader, f), f);
    const lines = news.map(OverlapNotes.line).join('\n');
    return HintText.of('context-overlap').replace('{{lines}}', () => lines);
  }

  knows(pair: string): boolean {
    return this.pairs.has(pair);
  }

  private isNew(old: { kind: string; files: Set<string> } | undefined, f: Found): boolean {
    if (!old) return true;
    return (f.kind === 'folder' && old.kind === 'copy') || f.files.some((p) => !old.files.has(p));
  }

  private keep(key: string, f: Found): void {
    const old = this.told.get(key);
    this.told.delete(key);
    this.told.set(key, { kind: f.kind, files: new Set([...(old?.files ?? []), ...f.files]) });
    this.pairs.add(f.id);
    for (const set of [this.told, this.pairs])
      for (const first of set.keys()) {
        if (set.size <= OverlapNotes.KNOWN) break;
        set.delete(first);
      }
  }

  private static line({ other, files, kind, at }: Found): string {
    const say = OverlapNotes.plain;
    const who = other.name === null ? '사용자의 다른' : `${say(other.name, 40)}의`;
    const more = files.length - OverlapNotes.FILES;
    const shown = files.slice(0, OverlapNotes.FILES).map((p) => say(p, 200));
    const when = new Date(at);
    const time = [when.getHours(), when.getMinutes()].map((n) => String(n).padStart(2, '0'));
    return [
      `- ${shown.join(', ')}${more > 0 ? ` 외 ${more}개` : ''}: ${who} ${TOOL[other.tool]}`,
      `(${say(other.computer, 40)}, ${other.working ? '지금 일하는 중' : '답을 마침'}),`,
      `${when.getMonth() + 1}월 ${when.getDate()}일 ${time.join(':')}에 고침. ${RISK[kind]}`,
    ].join(' ');
  }

  /** 줄바꿈 · 보이지 않는 글자 · 꺾쇠를 빼고 자른다: 이름이나 경로로 지시문의 틀을 흉내 내지 못하게 */
  private static plain(text: string, max: number): string {
    const clean = [...text.replace(/[\p{C}\p{Z}<>]+/gu, ' ').trim()];
    return clean.length <= max ? clean.join('') : `${clean.slice(0, max - 1).join('')}…`;
  }

  private static key(reader: string, f: Found): string {
    return `${reader}\0${f.id}`;
  }
}
