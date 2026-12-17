import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Confirm } from './hands';
import type { HubStatus } from './hub-link';

// 셸(Tauri)과 core 사이 (docs/허브.md 1장). 셸이 core를 옆 프로세스로 띄우고 표준 입출력으로 JSON 한 줄씩 주고받는다.
//   core → 셸: { type: 'status', ...HubStatus } · { type: 'confirm', id, hand, verb, summary }
//   셸 → core: { type: 'confirm', id, ok } · { type: 'pause', paused } · { type: 'grantOff', grantId } · { type: 'quit' }
// 확인은 그 컴퓨터 화면에서 사람이 누른 것만 받는다. 답이 없으면 시간이 지나 거절 (원칙 7)

export interface ShellCommands {
  pause(paused: boolean): void;
  grantOff(grantId: string): void;
  quit(): void;
}

export class ShellBridge implements Confirm {
  static readonly CONFIRM_MS = 60_000;
  private readonly pending = new Map<string, (ok: boolean) => void>();

  constructor(
    private readonly input: NodeJS.ReadableStream,
    private readonly output: NodeJS.WritableStream,
  ) {}

  listen(commands: ShellCommands): void {
    createInterface({ input: this.input }).on('line', (line) => this.line(line, commands));
  }

  status(status: HubStatus): void {
    this.write({ type: 'status', ...status });
  }

  ask(question: { hand: string; verb: string; summary: string }): Promise<boolean> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, false), ShellBridge.CONFIRM_MS);
      this.pending.set(id, (ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
      this.write({ type: 'confirm', id, ...question });
    });
  }

  private line(line: string, commands: ShellCommands): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === 'confirm' && typeof msg.id === 'string') this.settle(msg.id, msg.ok === true);
    if (msg.type === 'pause' && typeof msg.paused === 'boolean') commands.pause(msg.paused);
    if (msg.type === 'grantOff' && typeof msg.grantId === 'string') commands.grantOff(msg.grantId);
    if (msg.type === 'quit') commands.quit();
  }

  private settle(id: string, ok: boolean): void {
    const done = this.pending.get(id);
    this.pending.delete(id);
    done?.(ok);
  }

  private write(msg: Readonly<Record<string, unknown>>): void {
    this.output.write(`${JSON.stringify(msg)}\n`);
  }
}
