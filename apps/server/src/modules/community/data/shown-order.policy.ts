// 보인 순서 (2026-11-29): blog.app_code.shown을 받을지. 사건의 order는 앱 줄의 version이라 보일 때마다 커진다
// (앞 버전으로 되돌리기도 새 보이기다). 마지막으로 맞춘 순서보다 작은 사건은 늦게 온 것이라 넘기고, 같은 것은 다시 맞춘다
// (두 번 받아도 같다). order가 없는 옛 사건(이 규칙 전에 쌓인 것)은 순서를 남긴 적이 없을 때만 받는다.
// 표(app_table_marks)와 함수 묶음(app_functions.shown_order)이 같은 규칙을 쓴다
export class ShownOrder {
  static applies(kept: number | null, incoming: number | null): boolean {
    if (incoming === null) return kept === null;
    return kept === null || incoming >= kept;
  }
}
