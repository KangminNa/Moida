// 제안 모두 받기의 셈 (K2b, docs/작업장.md 19.4): 받은 제안이 바꾼 문단 수. AI 없이 빈 줄로 나눈 문단을 견준다.
// 편집기의 문단 고르기(웹 SuggestionPane)만큼 정확하지 않아도 된다: 닫은 제안의 accepted 칸에 적는 수다
export class SuggestionMerge {
  /** 제안 글의 문단 가운데 원래 글에 없는 것의 수 (바뀐 · 새 문단). 다 같으면 0 */
  static changed(base: string, body: string): number {
    const before = new Set(SuggestionMerge.paragraphs(base));
    return SuggestionMerge.paragraphs(body).filter((p) => !before.has(p)).length;
  }

  private static paragraphs(text: string): string[] {
    return text
      .replace(/\r\n/g, '\n')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
  }
}
