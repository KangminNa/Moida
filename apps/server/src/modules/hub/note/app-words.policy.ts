import { RuleViolation } from '../../platform';

// 정리한 글에 사람 이름 · 보낸 글이 섞였는지 (V5c, docs/허브.md 5z-2장). 지시문도 적지 말라고 하지만 서버가 한 번 더 본다.
// 맡긴 일의 목표(hub.scripts)에서 받는 사람과 따옴표 안의 글을 꺼내 견준다. 따옴표 안의 글이 화면에서 누른 자리의 이름이면 단추다
const PERSONAL = [/[\w.+-]+@[\w-]+(\.[\w-]+)+/, /\d(?:[\d -]{6,})\d/];
const QUOTED = /"([^"\n]{2,})"|'([^'\n]{2,})'|“([^”\n]{2,})”|‘([^’\n]{2,})’/g;
const RECEIVERS =
  /((?:[^\s,"'“”‘’]+(?:\s*,\s*|\s+))*[^\s,"'“”‘’]+?)(?:에게|한테|(?<!함)께|님)(?![가-힣])/g;
const JOINED = /^(.{2,}?)(?:이랑|하고|랑|과|와)$/;
/** 사람을 두루 가리키는 말은 이름이 아니다 */
const ANYONE =
  /^(사람|친구|상대|상대방|동료|모두|여러|여러 ?명|팀|고객|담당자|관리자|받는 ?사람|보낸 ?사람|그|나)$/;

// biome-ignore lint/complexity/noStaticOnlyClass: 규칙 하나 (상태 없음)
export class AppWordsPolicy {
  /** 목표가 없으면(기록이 아직 오지 않은 일) 메일 주소 · 긴 번호만 본다 */
  static assertClean(goal: string, labels: readonly string[], texts: readonly string[]): void {
    const secret = AppWordsPolicy.secrets(goal, labels);
    for (const text of texts)
      if (PERSONAL.some((p) => p.test(text)) || secret.some((s) => text.includes(s)))
        throw new RuleViolation('사람 이름이나 보낸 글이 섞였어요').because('personal');
  }

  private static secrets(goal: string, labels: readonly string[]): string[] {
    const quoted = [...goal.matchAll(QUOTED)]
      .map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim())
      .filter((q) => !labels.some((l) => l.includes(q)));
    const plain = goal.replace(QUOTED, ' ');
    const people = [...plain.matchAll(RECEIVERS)].flatMap((m) => AppWordsPolicy.names(m[1] ?? ''));
    return [...quoted, ...people].filter((s) => s.length >= 2 && !ANYONE.test(s));
  }

  /** "최유나와 김도윤" → 둘. 조사 없이 앞에 있는 말은 이름이 아니다 */
  private static names(raw: string): string[] {
    const words = raw.split(/\s+/);
    const out = [words.at(-1) ?? ''];
    for (const word of words.slice(0, -1).reverse()) {
      const joined = JOINED.exec(word)?.[1] ?? (word.endsWith(',') ? word.slice(0, -1) : null);
      if (joined === null) break;
      out.push(...joined.split(','));
    }
    return out.flatMap((w) => w.split(',')).map((w) => w.trim());
  }
}
