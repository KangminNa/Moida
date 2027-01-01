/** 사람이 직접 하는 일을 하는 도구의 종류 (원칙 7) */
export type ToolRiskKind = 'delete' | 'send' | 'pay' | 'ship';

// MCP 도구가 지우기 · 보내기 · 결제 · 배포인가 (2027-01-01, docs/MCP.md 13장). 서비스의 표시(destructiveHint)와 도구 이름을 함께 본다:
// 표시는 지우기만 알리고, 보내기와 결제는 표시할 칸이 규격에 없다. 이름은 낱말로 나눠 본다 (send_email · deletePage · API-post-search).
// 저장하지 않고 읽을 때마다 정하므로 이미 붙인 MCP에도 바로 걸린다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. ToolCatalog가 쓴다
export class ToolRisk {
  /** 어디에 있어도 걸리는 낱말 */
  private static readonly ALWAYS: Readonly<Record<string, ToolRiskKind>> = {
    ...ToolRisk.each('delete', 'delete remove destroy erase purge uninstall unpublish'),
    ...ToolRisk.each('send', 'send resend'),
    ...ToolRisk.each('pay', 'purchase'),
  };
  /** 읽는 말이 앞에 오면 걸리지 않는 낱말 (list_replies · get_checkout) */
  private static readonly VERBS: Readonly<Record<string, ToolRiskKind>> = {
    ...ToolRisk.each('delete', 'trash wipe truncate'),
    ...ToolRisk.each('send', 'reply forward publish tweet retweet broadcast dm'),
    ...ToolRisk.each('send', 'share invite email mail sms notify'),
    ...ToolRisk.each('pay', 'pay buy charge refund payout withdraw checkout donate'),
    ...ToolRisk.each('ship', 'deploy redeploy'),
  };
  /** 이름이 명사로 시작하기도 하는 낱말: 뒤에 읽는 말이 있으면 걸리지 않는다 (email_search) */
  private static readonly NOUNS = ToolRisk.set(
    'trash tweet broadcast dm invite email mail sms pay charge refund payout checkout',
  );
  private static readonly READS = ToolRisk.set(
    'get list search find read fetch query count describe view show lookup retrieve check preview validate estimate calculate analyze summarize draft is has',
  );
  /** 만드는 말: 뒤에 오는 것이 메시지 · 결제면 보내기 · 결제다 (add_message · create_payment) */
  private static readonly MAKES = ToolRisk.set(
    'create add post new make place submit issue confirm capture finalize schedule write start execute run update approve transfer',
  );
  private static readonly SENT = ToolRisk.set(
    'message messages email emails mail sms tweet post posts story reel invitation invite campaign broadcast newsletter',
  );
  private static readonly PAID = ToolRisk.set(
    'payment payments order orders invoice invoices payout refund charge checkout subscription purchase money funds',
  );
  private static readonly MERGED = ToolRisk.set('pull pr prs mr request requests branch branches');
  /** 지우기가 아닌 remove: 그림의 배경 · 잡음 지우기 */
  private static readonly EDITED = ToolRisk.set('background bg noise watermark');
  /** 나누지 않은 이름 (sendmessage · deleteissue) */
  private static readonly GLUED = /^(delete|remove|send)(?!er|ing|d$|s$)[a-z]{3,}$/;

  static of(name: string, destructive: boolean): ToolRiskKind | null {
    if (destructive) return 'delete';
    const words = ToolRisk.words(name);
    // get_and_delete처럼 이은 이름은 마디마다 본다
    const parts: string[][] = [[]];
    for (const w of words)
      if (w === 'and' || w === 'or' || w === 'then') parts.push([]);
      else parts.at(-1)?.push(w);
    for (const part of parts) {
      const risk = ToolRisk.part(part);
      if (risk) return risk;
    }
    return null;
  }

  private static part(words: readonly string[]): ToolRiskKind | null {
    for (const [i, word] of words.entries()) {
      const edited = word === 'remove' && ToolRisk.EDITED.has(words[i + 1] ?? '');
      const sure = ToolRisk.ALWAYS[word];
      if (sure && !edited) return sure;
      const glued = ToolRisk.GLUED.exec(word)?.[1];
      if (glued) return ToolRisk.ALWAYS[glued] ?? null;
    }
    for (const [i, word] of words.entries()) {
      if (ToolRisk.READS.has(word)) return null;
      const rest = words.slice(i + 1);
      const reads = rest.some((w) => ToolRisk.READS.has(w));
      const verb = ToolRisk.VERBS[word];
      if (verb && !(reads && ToolRisk.NOUNS.has(word))) return verb;
      if (word === 'merge' && rest.some((w) => ToolRisk.MERGED.has(w))) return 'ship';
      if (!ToolRisk.MAKES.has(word)) continue;
      if (reads) return null;
      if (rest.some((w) => ToolRisk.PAID.has(w))) return 'pay';
      if (rest.some((w) => ToolRisk.SENT.has(w))) return 'send';
    }
    return null;
  }

  private static words(name: string): string[] {
    return name
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w !== '');
  }

  private static each(kind: ToolRiskKind, words: string): Record<string, ToolRiskKind> {
    return Object.fromEntries(words.split(' ').map((w) => [w, kind]));
  }

  private static set(words: string): ReadonlySet<string> {
    return new Set(words.split(' '));
  }
}
