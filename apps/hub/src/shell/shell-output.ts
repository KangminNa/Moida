// 명령의 출력 한 줄기 (stdout 또는 stderr). 앞 8KB와 뒤 24KB만 남기고 가운데는 버린 바이트 수만 센다.
// 결과는 서버(script.end, 128KB)까지 가므로 한 단계의 출력이 그 몫을 다 쓰지 않게 한다

const HEAD = 8 * 1024;
const TAIL = 24 * 1024;

export class ShellOutput {
  private head = Buffer.alloc(0);
  private tail: Buffer[] = [];
  private tailBytes = 0;
  private dropped = 0;

  push(chunk: Buffer): void {
    let rest = chunk;
    if (this.head.length < HEAD) {
      const take = rest.subarray(0, HEAD - this.head.length);
      this.head = Buffer.concat([this.head, take]);
      rest = rest.subarray(take.length);
    }
    if (rest.length === 0) return;
    this.tail.push(rest);
    this.tailBytes += rest.length;
    while (this.tailBytes > TAIL) {
      const first = this.tail[0] as Buffer;
      const over = this.tailBytes - TAIL;
      if (first.length <= over) {
        this.tail.shift();
        this.tailBytes -= first.length;
        this.dropped += first.length;
      } else {
        this.tail[0] = first.subarray(over);
        this.tailBytes -= over;
        this.dropped += over;
      }
    }
  }

  text(): string {
    const tail = Buffer.concat(this.tail).toString('utf8');
    const head = this.head.toString('utf8');
    if (this.dropped === 0) return head + tail;
    return `${head}\n…(가운데 ${this.dropped}바이트 줄임)…\n${tail}`;
  }
}
