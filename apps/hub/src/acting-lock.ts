// 허브 하나에 손을 대는 스크립트는 한 번에 하나 (H3c, docs/허브.md 6장, Freefall acting.py · DeskDive owner).
// 브라우저 · 파일 · 셸을 합쳐 하나다: 셸이 브라우저 프로필 폴더를 건드리는 것 같은 교차를 막는다.
// 미리 보기(dry_run)는 손을 대지 않아 줄을 서지 않는다 (HubLink가 부르지 않는다).
// 기다리는 동안 앞에 몇 개가 있는지 알리고(queued), 멈추면 줄에서 빠진다
export class ActingLock {
  private holder: string | null = null;
  private readonly line: { id: string; go: () => void }[] = [];

  get waiting(): number {
    return this.line.length;
  }

  /** 차례가 오면 풀린다. 앞에 있는 수는 ahead로 알린다 (바로 잡으면 알리지 않는다). 멈추면 signal의 까닭으로 거절 */
  take(id: string, signal: AbortSignal, ahead: (n: number) => void): Promise<void> {
    if (this.holder === null) {
      this.holder = id;
      return Promise.resolve();
    }
    ahead(this.line.length + 1);
    return new Promise((resolve, reject) => {
      const entry = {
        id,
        go: () => {
          signal.removeEventListener('abort', quit);
          resolve();
        },
      };
      const quit = () => {
        const i = this.line.indexOf(entry);
        if (i >= 0) this.line.splice(i, 1);
        reject(signal.reason);
      };
      if (signal.aborted) return quit();
      signal.addEventListener('abort', quit, { once: true });
      this.line.push(entry);
    });
  }

  /** 쥔 것이 끝났다: 다음 차례에게 */
  release(id: string): void {
    if (this.holder !== id) return;
    const next = this.line.shift();
    this.holder = next?.id ?? null;
    next?.go();
  }
}
