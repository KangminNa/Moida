// 미리 보기 모드 (H4h, docs/허브.md 5g장). 이 컴퓨터에서만 켜고 끄는 스위치다: 켜면 쓰기 동작은 대상만 표시하고 하지 않는다.
// 서버 · Moda는 이 스위치를 바꾸지 못한다 (결과의 previewed로 넘긴 것만 안다)

export class PreviewMode {
  private value = false;
  private count = 0;

  constructor(private readonly onChange: (on: boolean, skipped: number) => void = () => {}) {}

  get on(): boolean {
    return this.value;
  }

  /** 켜고 끈다. 켤 때마다 넘긴 수를 0부터 센다 */
  set(on: boolean): void {
    if (on && !this.value) this.count = 0;
    this.value = on;
    this.onChange(this.value, this.count);
  }

  /** 스크립트 하나가 넘긴 쓰기 동작의 수 */
  skipped(n: number): void {
    if (n <= 0) return;
    this.count += n;
    this.onChange(this.value, this.count);
  }
}
