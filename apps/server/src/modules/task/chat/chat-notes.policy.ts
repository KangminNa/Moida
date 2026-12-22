/** 코드 화면에서 줄에 적은 메모 하나 (O3). to가 없으면 한 줄, quote는 그 줄의 코드 */
export type CodeNote = {
  readonly path: string;
  readonly line: number;
  readonly to: number | null;
  readonly quote: string;
  readonly body: string;
};

// 줄 메모 (O3 2026-12-22, docs/허브.md 5o): 여러 줄에 적은 메모를 말 하나로 묶는다. Moda가 파일 · 줄 · 그 줄의 코드로 자리를 찾는다
// (그사이 줄 번호가 밀려도 코드로 찾게). 하라는 말은 사람이 적은 메모뿐이고 서버는 자리만 붙인다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳
export class ChatNotes {
  static readonly MAX = 30;
  static readonly BODY_MAX = 2000;
  static readonly QUOTE_MAX = 1000;

  static join(message: string | null, notes: readonly CodeNote[]): string {
    return [message?.trim() || null, ...notes.map((n) => ChatNotes.one(n))]
      .filter((part) => part !== null)
      .join('\n\n');
  }

  private static one(n: CodeNote): string {
    const lines = n.to !== null && n.to > n.line ? `${n.line}-${n.to}` : `${n.line}`;
    const head = `${n.path}:${lines}`;
    if (n.quote.trim() === '') return `${head}\n${n.body.trim()}`;
    // 코드 안의 ```보다 긴 울타리로 감싼다
    const longest = Math.max(2, ...(n.quote.match(/`+/g) ?? []).map((run) => run.length));
    const fence = '`'.repeat(longest + 1);
    return `${head}\n${fence}\n${n.quote}\n${fence}\n${n.body.trim()}`;
  }
}
