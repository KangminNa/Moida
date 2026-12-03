import type { SkillLessonRow } from '../task.tables';

/** SKILL.md에 얹는 교훈 한 줄의 칸 */
export type LessonLine = Pick<
  SkillLessonRow,
  'skill' | 'seq' | 'body' | 'helpful' | 'harmful' | 'source_task_id'
>;

// 교훈 줄을 스킬에 얹고 견주는 규칙 (Moida 2 S4c, docs/운영.md 5.1 · 5.2의 4). 상태 없음.
// 쓰는 교훈(active)은 러너에게 줄 때 SKILL.md의 "## 교훈"에 "- L<n> 글 (출처 일 · 도움 · 해로움)"로 얹힌다: 저장된 판(해시 · 점수)은
// 그대로이고 얹은 글만 다르다. 같은 교훈인지는 글자 둘씩 묶은 조각의 겹침(Dice)으로 본다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. 스킬 판 고르기 · 교훈 쓰기가 쓴다
export class LessonLines {
  /** 교훈을 얹는 절의 제목 줄. 절과 그 안내 문장은 스킬 파일(SKILL.md)이 둔다 */
  static readonly SECTION = /^##\s+교훈\s*$/;
  /** 스킬 하나에 얹는 교훈 수 (도움 - 해로움이 큰 것부터) */
  static readonly PER_SKILL = 12;
  /** 같은 교훈으로 보는 겹침 */
  static readonly SIMILAR = 0.6;
  /** 해로움이 이만큼 쌓이고 도움보다 많으면 서버가 내린다 (5.2의 4) */
  static readonly HARM_RETIRE = 3;

  /** 이 교훈을 내릴 때인가 */
  static harmful(l: Pick<SkillLessonRow, 'helpful' | 'harmful'>): boolean {
    return l.harmful >= LessonLines.HARM_RETIRE && l.harmful > l.helpful;
  }

  /** SKILL.md의 교훈 절 끝에 교훈을 얹는다. 교훈이 없거나 절이 없는 스킬은 그대로 */
  static overlay(skillMd: string, lessons: readonly LessonLine[]): string {
    const all = skillMd.split('\n');
    const at = all.findIndex((l) => LessonLines.SECTION.test(l.trim()));
    if (lessons.length === 0 || at < 0) return skillMd;
    const block = lessons.map((l) => LessonLines.line(l)).join('\n');
    const rest = all.slice(at + 1);
    const next = rest.findIndex((l) => /^##? /.test(l));
    const end = next < 0 ? all.length : at + 1 + next;
    const before = all.slice(0, end).join('\n').trimEnd();
    const after = all.slice(end).join('\n');
    return `${before}\n\n${block}\n${after ? `\n${after}` : ''}`;
  }

  /** 두 글이 같은 교훈인가 */
  static similar(a: string, b: string): boolean {
    return LessonLines.dice(a, b) >= LessonLines.SIMILAR;
  }

  static dice(a: string, b: string): number {
    const x = LessonLines.grams(a);
    const y = LessonLines.grams(b);
    if (x.size === 0 || y.size === 0) return a.trim() === b.trim() ? 1 : 0;
    let both = 0;
    for (const g of x) if (y.has(g)) both += 1;
    return (2 * both) / (x.size + y.size);
  }

  private static line(l: LessonLine): string {
    const from = l.source_task_id ? `출처 일 ${l.source_task_id.slice(0, 8)} · ` : '';
    return `- L${l.seq} ${l.body} (${from}도움 ${l.helpful} · 해로움 ${l.harmful})`;
  }

  private static grams(text: string): Set<string> {
    const s = text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
    const out = new Set<string>();
    for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2));
    return out;
  }
}
