// 교훈 줄의 도움 · 해로움 세기 (Moida 2 S4c, 배운 규칙의 RuleMarks를 스킬의 교훈으로 옮김). 상태 없음.
// 에이전트는 답 끝에 "따른 교훈: moida-newsletter/L3, moida-code/L1" 한 줄을 적고(SKILL.md의 "## 교훈" 안내), 서버가 submit_result에서
// 그 줄을 떼어 result.lessons(이름 목록)로 둔다. 검토자는 판정 JSON의 lessons에 이름마다 helpful · harmful을 적을 수 있다
// (틀 result-review). 둘 다 AI가 쓴 글이라 모양을 믿지 않는다: 이름 모양이 아니거나 너무 많으면 버린다.
// 세는 근거(source)는 판정 작업 · 결재마다 하나라 두 번 와도 한 번만 센다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 결과 받기 · 판정 · 수정 요청이 함께 쓴다
export class LessonMarks {
  static readonly HELPFUL = 'helpful';
  static readonly HARMFUL = 'harmful';
  /** 일 하나가 따랐다고 적는 교훈 수 */
  static readonly FOLLOWED_MAX = 20;
  /** 교훈 이름: <스킬>/L<번호> */
  static readonly NAME = /^([a-z0-9][a-z0-9-]{0,39})\/L([1-9][0-9]{0,5})$/;
  /** 답 끝의 따른 교훈 줄 (쉼표 · 가운뎃점 · 띄어쓰기로 나눈다) */
  private static readonly LINE =
    /^[ \t]*따른 교훈[ \t]*[:：][ \t]*((?:[a-z0-9][a-z0-9-]{0,39}\/L\d+[ \t,·]*)+)[ \t]*$/m;
  private static readonly ITEM = /([a-z0-9][a-z0-9-]{0,39}\/L[1-9]\d{0,5})/g;

  /** 판정 작업 하나의 근거 */
  static verdictSource(judgeTaskId: string): string {
    return `verdict:${judgeTaskId}`;
  }

  /** 관리자의 수정 요청 하나의 근거 */
  static approvalSource(approvalId: string): string {
    return `approval:${approvalId}`;
  }

  /** 이름 → 스킬 · 번호. 모양이 틀리면 null */
  static parse(name: string): { skill: string; seq: number } | null {
    const found = LessonMarks.NAME.exec(name.trim());
    return found ? { skill: found[1] ?? '', seq: Number(found[2]) } : null;
  }

  /** 받은 이름 목록 (result.lessons): 모양이 맞는 것만, 겹친 것은 하나로, FOLLOWED_MAX개까지. 모양이 틀리면 null */
  static namesOf(value: unknown): string[] | null {
    if (!Array.isArray(value) || value.length > LessonMarks.FOLLOWED_MAX) return null;
    const names = value.filter(
      (v): v is string => typeof v === 'string' && LessonMarks.NAME.test(v),
    );
    return names.length === value.length ? [...new Set(names)] : null;
  }

  /** 결과 글에서 따른 교훈 줄을 떼어 낸다: 남은 글과 이름들. 줄이 없으면 그대로와 빈 목록 */
  static split(text: string): { text: string; names: string[] } {
    const found = LessonMarks.LINE.exec(text);
    if (!found) return { text, names: [] };
    const names = [...(found[1] ?? '').matchAll(LessonMarks.ITEM)].map((m) => m[1] ?? '');
    const rest = `${text.slice(0, found.index)}${text.slice(found.index + found[0].length)}`;
    return {
      text: rest.replace(/\n{3,}/g, '\n\n').trimEnd(),
      names: [...new Set(names)].slice(0, LessonMarks.FOLLOWED_MAX),
    };
  }

  /** 검토자가 판정 JSON의 lessons에 적은 표시: 이름 → helpful · harmful. 못 읽는 줄은 버린다 */
  static fromReview(text: string): Map<string, string> {
    const marks = new Map<string, string>();
    const json = LessonMarks.jsonOf(text);
    const lines = Array.isArray(json?.lessons)
      ? json.lessons.slice(0, LessonMarks.FOLLOWED_MAX)
      : [];
    for (const line of lines) {
      const row = (line ?? {}) as { id?: unknown; mark?: unknown };
      const name = typeof row.id === 'string' ? row.id.trim() : '';
      if (!LessonMarks.NAME.test(name)) continue;
      if (row.mark === LessonMarks.HELPFUL || row.mark === LessonMarks.HARMFUL)
        marks.set(name, row.mark);
    }
    return marks;
  }

  /**
   * 판정 하나로 셀 표시: 검토자가 적은 것은 그대로, 따른 교훈 가운데 적지 않은 것은 통과면 도움.
   * 따르지 않은 교훈에 적은 표시도 센다 (검토자가 "이 교훈을 따랐으면 좋았다"고 본 것)
   */
  static ofVerdict(
    followed: readonly string[],
    passed: boolean,
    reviewed: ReadonlyMap<string, string>,
  ): Map<string, string> {
    const marks = new Map(reviewed);
    if (passed)
      for (const name of followed) if (!marks.has(name)) marks.set(name, LessonMarks.HELPFUL);
    return marks;
  }

  /** 글 안의 JSON 한 덩어리 (검토의 답은 JSON 한 줄이지만 앞뒤에 글이 붙기도 한다) */
  private static jsonOf(text: string): Record<string, unknown> | null {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      const value: unknown = JSON.parse(text.slice(start, end + 1));
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
}
