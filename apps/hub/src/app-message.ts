import type { Tool } from '@moida/transcript';

/** 앱 화면이 보낸 한 줄에서 칸을 모양대로 읽는다 (AppBridge.receive) */
export class AppMessage {
  private constructor(readonly msg: Readonly<Record<string, unknown>>) {}

  /** JSON 객체가 아니면 null */
  static read(line: string): AppMessage | null {
    try {
      const msg = JSON.parse(line) as Record<string, unknown> | null;
      return typeof msg === 'object' && msg !== null ? new AppMessage(msg) : null;
    } catch {
      return null;
    }
  }

  readonly str = (k: string): string | null =>
    typeof this.msg[k] === 'string' ? (this.msg[k] as string) : null;

  readonly bool = (k: string): boolean | null =>
    typeof this.msg[k] === 'boolean' ? (this.msg[k] as boolean) : null;

  uuid(k: string): string | null {
    const id = this.str(k);
    return id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
  }

  /** 도구 목록. 없으면 null, 모르는 이름은 뺀다 */
  get tools(): Tool[] | null {
    if (!Array.isArray(this.msg.tools)) return null;
    return this.msg.tools.filter((t): t is Tool => t === 'claude_code' || t === 'codex');
  }
}
