// 디자인 기준 검사가 보는 파일 하나: 이름 · 크기 · 글(HTML · CSS만, 그 밖은 null). 결과 화면 묶음(ShotBundle)이 만든다
// (2026-12-05 S9: 앱 코드 검사의 AppCodeEntry를 앱과 함께 지우며 옮김)
export class ScreenFile {
  constructor(
    readonly name: string,
    readonly size: number,
    readonly text: string | null,
  ) {}
}
