import { createHash } from 'node:crypto';

// 저장한 뒤 새로 나온 줄 견주기 (docs/허브.md 8n-7장). 번호 · 값 · 쓴 글 · 숫자를 가려 다음에도 같은 줄이 되게 한다

/** 됐다는 글 */
export const DONE =
  /(했|됐|었|였|꿨|렸|냈|쳤|났)(습니다|어요|음)|완료|성공|\b(saved|success\w*|created|updated|completed?)\b/i;
export const BAD =
  /실패|오류|에러|못|않|없|필수|입력하|확인하|다시|주의|경고|초과|반려|fail|error|invalid|required|warning|unable|cannot/i;
/** 쓴 글이 있던 자리 */
export const WROTE = '{쓴 글}';
/** 새로 나온 줄이 이보다 많으면 결과 글이 아니라 다른 화면이다 */
export const FRESH_MAX = 20;

/** hide는 이번에 쓴 글을 가린다 */
export function plainLines(
  lines: readonly string[],
  hide: (line: string) => string,
): ReadonlySet<string> {
  const plain = (line: string) =>
    hide(
      line
        .replace(/\[\d+\]/g, '[#]')
        .replace(/ 값="[^"]*"/g, '')
        .replace(/ (켜짐|꺼짐|고름|펼침|못 누름)/g, ''),
    )
      .replace(/\d[\d.,:/-]*/g, '#')
      .trim();
  return new Set(lines.map(plain).filter(Boolean));
}

export function doneIn(lines: readonly string[]): string[] {
  return lines.filter((l) => DONE.test(l) && !BAD.test(l));
}

/** 남길 때는 견줄 수만 있게 줄인다 */
export function lineKey(line: string): string {
  return createHash('sha256').update(line).digest('hex').slice(0, 12);
}
