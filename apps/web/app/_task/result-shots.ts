// 결과 화면 (2026-11-29): 러너가 찍은 데스크톱 · 폰 그림(서버의 shot 결과물)은 결과물 목록과 나눠
// 대화의 결과 카드와 작업 상세에 "결과 화면"으로 싣는다. 페이지 · 앱 코드 묶음에는 들지 않는다

/** 찍은 그림의 이름 → 화면에 보이는 이름 (러너 ResultShots.CARD의 결과물 이름) */
const VIEWS: Readonly<Record<string, string>> = {
  '결과화면-데스크톱.png': '데스크톱',
  '결과화면-폰.png': '폰',
};

/** 결과물을 결과 화면과 나머지로 나눈다. 결과 화면은 데스크톱 → 폰 순서 */
export function splitShots<T extends { name: string; shot: boolean }>(
  outputs: readonly T[],
): { shots: T[]; rest: T[] } {
  const order = Object.keys(VIEWS);
  const rank = (o: T) => (order.includes(o.name) ? order.indexOf(o.name) : order.length);
  return {
    shots: outputs.filter((o) => o.shot).sort((a, b) => rank(a) - rank(b)),
    rest: outputs.filter((o) => !o.shot),
  };
}

/** 결과 화면 그림의 이름 (모르는 이름이면 파일 이름 그대로) */
export function shotLabel(name: string): string {
  return VIEWS[name] ?? name;
}
