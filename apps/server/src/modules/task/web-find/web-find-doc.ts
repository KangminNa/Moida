import type { WebFindRow } from '../task.tables';
import type { WebFindResultShape } from './web-find.view';

// 찾기 흐름의 글 (2026-12-12): 이어 묻는 일의 지시에 싣는 앞 차례들과, 프로젝트로 정리할 때 프로젝트 폴더에 남기는 문서(md).
// 둘 다 결과 칸(WebFindResultInput이 만든 모양)만 읽는다
export class WebFindDoc {
  /** 지시에 싣는 앞 차례의 글 한도 (일의 지시 20,000자 안에서) */
  private static readonly EARLIER_MAX = 12_000;

  constructor(private readonly turns: readonly Readonly<WebFindRow>[]) {}

  /** 이어 묻는 일의 지시: 앞 차례마다 물음 · 요약 · 카드 · 읽은 곳. 길면 오래된 차례부터 뺀다 */
  earlier(): string {
    const blocks = this.turns.map((t, i) => WebFindDoc.turnBrief(t, i + 1));
    while (blocks.length > 1 && blocks.join('\n').length > WebFindDoc.EARLIER_MAX) blocks.shift();
    return blocks.join('\n').slice(0, WebFindDoc.EARLIER_MAX);
  }

  /** 프로젝트 폴더의 문서: 차례마다 조건 · 요약 · 카드, 끝에 출처 링크 */
  markdown(): string {
    const first = this.turns[0];
    const lines = [WebFindDoc.head(1, `찾기 · ${first?.q ?? ''}`), ''];
    const links = new Map<string, string>();
    this.turns.forEach((t, i) => {
      const r = WebFindDoc.resultOf(t);
      lines.push(WebFindDoc.head(2, `${i + 1}. ${t.q}`), '');
      const conditions = t.conditions as string[];
      if (conditions.length > 0) lines.push(`조건: ${conditions.join(' · ')}`, '');
      if (r === null) {
        lines.push('결과 없음', '');
        return;
      }
      if (r.summary) lines.push(r.summary, '');
      for (const card of r.cards) {
        lines.push(WebFindDoc.head(3, card.title), '', `- 출처: [${card.source}](${card.url})`);
        for (const fact of card.facts) lines.push(`- ${fact.label}: ${fact.value}`);
        lines.push(`- 맞는 까닭: ${card.why}`, '');
        links.set(card.url, `${card.title} · ${card.source}`);
      }
      if (r.dropped.length > 0)
        lines.push(`뺀 것: ${r.dropped.map((d) => `${d.title} (${d.reason})`).join(' · ')}`, '');
    });
    if (links.size > 0) {
      lines.push(WebFindDoc.head(2, '출처'), '');
      for (const [url, name] of links) lines.push(`- [${name}](${url})`);
      lines.push('');
    }
    return lines.join('\n');
  }

  /** 문서의 제목 줄. 지시문이 아니라 관리자가 보는 문서라 틀(moida-runner)에 두지 않는다 */
  private static head(level: 1 | 2 | 3, text: string): string {
    return `${'#'.repeat(level)} ${text}`;
  }

  private static turnBrief(t: Readonly<WebFindRow>, n: number): string {
    const r = WebFindDoc.resultOf(t);
    const lines = [`[${n}] 물음: ${t.q}`];
    const conditions = t.conditions as string[];
    if (conditions.length > 0) lines.push(`조건: ${conditions.join(' · ')}`);
    if (r === null) return [...lines, '결과 없음'].join('\n');
    if (r.summary) lines.push(`요약: ${r.summary}`);
    for (const card of r.cards) {
      const facts = card.facts.map((f) => `${f.label} ${f.value}`).join(', ');
      const read = card.readId ? ` · read_id ${card.readId}` : '';
      lines.push(
        `- ${card.title} · ${card.source} · ${card.url}${read}${facts ? ` · ${facts}` : ''}`,
      );
    }
    const sources = r.sources.map((s) =>
      s.loginUrl
        ? `${s.name}(로그인 필요)`
        : s.blocked
          ? `${s.name}(막힘)`
          : `${s.name}(${s.read})`,
    );
    if (sources.length > 0) lines.push(`읽은 곳: ${sources.join(', ')}`);
    return lines.join('\n');
  }

  private static resultOf(t: Readonly<WebFindRow>): WebFindResultShape | null {
    return t.result as WebFindResultShape | null;
  }
}
