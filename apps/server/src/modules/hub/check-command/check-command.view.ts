import type { CheckCommandRow } from '../hub.tables';

/** 폴더 하나의 준비 · 테스트 명령 (O4c). 정하지 않았으면 빈 글과 version 0 */
export class CheckCommandView {
  constructor(
    private readonly source: string,
    private readonly row: Readonly<CheckCommandRow> | null,
    private readonly granted: boolean,
  ) {}

  toJSON() {
    return {
      dir: this.source,
      prepare: this.row?.prepare ?? '',
      test: this.row?.test ?? '',
      version: this.row?.version ?? 0,
      /** 파일 쓰기와 셸 쓰기 권한이 모두 있는가. 없으면 저장할 수 없다 */
      granted: this.granted,
    };
  }
}
