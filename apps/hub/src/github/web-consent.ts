import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** core → 앱 webAdd: 웹에서 고른 저장소를 이 컴퓨터로 받아도 되는지 */
export interface WebAddView {
  /** 새 저장소는 묻지 않고 받는다 */
  readonly on: boolean;
  /** 지금 묻는 것. get은 새 폴더에 받기, open은 이 컴퓨터에 있던 폴더 열기 */
  readonly ask: WebAddAsk | null;
}

export interface WebAddAsk {
  readonly kind: 'get' | 'open';
  readonly name: string;
  readonly to: string;
}

export type WebAddAnswer = 'yes' | 'no' | 'stopped' | 'timeout';

// 웹에서 고른 저장소의 허용 (docs/허브.md 5d-8장). 새 폴더에 받는 것은 처음 한 번만 묻고 이 컴퓨터에 적어 둔다.
// 이미 있던 폴더를 여는 것은 그 안의 파일까지 허용하는 일이라 그때마다 묻는다. 받기는 한 번에 하나라 물음도 하나다
export class WebConsent {
  /** 컴퓨터 앞으로 올 때까지 */
  static readonly WAIT_MS = 10 * 60_000;
  private asking: WebAddAsk | null = null;
  private done: ((said: WebAddAnswer) => void) | null = null;
  private on: boolean;

  constructor(
    private readonly file: string,
    private readonly parts: {
      readonly show: (view: WebAddView) => void;
      /** 앱의 창을 띄운다 */
      readonly call: () => void;
      readonly waitMs?: number;
    },
  ) {
    this.on = this.read();
    this.show();
  }

  ask(q: WebAddAsk, signal: AbortSignal): Promise<WebAddAnswer> {
    if (signal.aborted) return Promise.resolve('stopped');
    if (q.kind === 'get' && this.on) return Promise.resolve('yes');
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => this.done?.('timeout'),
        this.parts.waitMs ?? WebConsent.WAIT_MS,
      );
      const stop = () => this.done?.('stopped');
      this.done = (said) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        this.done = null;
        this.asking = null;
        if (said === 'yes' && q.kind === 'get') this.set(true);
        else this.show();
        resolve(said);
      };
      signal.addEventListener('abort', stop);
      this.asking = q;
      this.show();
      this.parts.call();
    });
  }

  /** 이 컴퓨터 앞의 사람이 누른 것 */
  answer(ok: boolean): void {
    this.done?.(ok ? 'yes' : 'no');
  }

  /** 다음부터 다시 묻기 */
  reset(): void {
    this.set(false);
  }

  private set(on: boolean): void {
    this.on = on;
    if (on) {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(this.file, JSON.stringify({ on }), { mode: 0o600 });
    } else rmSync(this.file, { force: true });
    this.show();
  }

  private show(): void {
    this.parts.show({ on: this.on, ask: this.asking });
  }

  private read(): boolean {
    try {
      return (JSON.parse(readFileSync(this.file, 'utf8')) as { on?: unknown }).on === true;
    } catch {
      return false;
    }
  }
}
