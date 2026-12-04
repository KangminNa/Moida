import type { CardRow } from '../search.tables';

/** 메일에 싣는 카드의 칸 */
export type LetterCard = Pick<
  CardRow,
  'id' | 'title' | 'line' | 'url' | 'source_name' | 'category' | 'starts_on' | 'ends_on'
>;

/** 글 일이 쓴 본문 (search.articles.body) */
interface ArticleBody {
  title?: string;
  lead?: string;
  glance?: string[];
  items?: { cardId: string; title: string; lines: string[] }[];
  brief?: string[];
}

// 회차 한 통의 제목 · 본문 (docs/검색.md 13d, 서버, AI 없음): 목록 · 일정은 카드로, 뉴스레터는 글 일이 쓴 글로.
// 본문은 마크다운이고 메일 플러그인이 HTML로 그린다. 카드 글은 바깥 자료라 마크다운 기호를 지워 싣는다 (링크 · 굵게를 끼워 넣지 못하게)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class LetterBody {
  private static readonly SUBJECT_MAX = 120;

  static subject(q: string, slot: string, kind: 'issue' | 'not_found' = 'issue'): string {
    const day = `${Number(slot.slice(5, 7))}월 ${Number(slot.slice(8, 10))}일`;
    const head = kind === 'not_found' ? `${q}: 자료를 찾지 못했어요` : `${q} 소식 (${day})`;
    return LetterBody.plain(head).slice(0, LetterBody.SUBJECT_MAX);
  }

  /** 목록: 새 카드마다 제목 · 한 줄 · 출처 */
  static list(q: string, cards: readonly LetterCard[]): string {
    return [
      `"${LetterBody.plain(q)}"에 새로 들어온 자료 ${cards.length}개예요.`,
      '',
      ...cards.map((c) => LetterBody.item(c)),
    ].join('\n');
  }

  /** 일정: 날짜가 있는 카드를 날짜 차례로, 없는 카드는 맨 뒤 */
  static calendar(q: string, cards: readonly LetterCard[]): string {
    const dated = [...cards].sort((a, b) =>
      (a.starts_on ?? a.ends_on ?? '9999').localeCompare(b.starts_on ?? b.ends_on ?? '9999'),
    );
    const lines: string[] = [`"${LetterBody.plain(q)}"의 새 일정이에요.`, ''];
    let day = '';
    for (const c of dated) {
      const on = c.starts_on ?? c.ends_on ?? '';
      if (on !== day) {
        day = on;
        lines.push('', `### ${on === '' ? '날짜 없음' : on}`, '');
      }
      lines.push(LetterBody.item(c));
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  /** 뉴스레터: 글 일의 글 + 출처 */
  static article(raw: unknown, cards: readonly LetterCard[]): { title: string; markdown: string } {
    const body = (raw ?? {}) as ArticleBody;
    const byId = new Map(cards.map((c) => [c.id, c]));
    const lines: string[] = [];
    if (body.lead) lines.push(LetterBody.plain(body.lead), '');
    for (const g of body.glance ?? []) lines.push(`- ${LetterBody.plain(g)}`);
    for (const item of body.items ?? []) {
      lines.push('', `### ${LetterBody.plain(item.title)}`, '');
      for (const l of item.lines) lines.push(LetterBody.plain(l), '');
      const card = byId.get(item.cardId);
      if (card) lines.push(`[${LetterBody.plain(card.source_name)}](${LetterBody.link(card.url)})`);
    }
    for (const b of body.brief ?? []) lines.push(`- ${LetterBody.plain(b)}`);
    return { title: LetterBody.plain(body.title ?? ''), markdown: lines.join('\n').trim() };
  }

  /** 요청 글인데 자료를 찾지 못함 */
  static notFound(q: string): string {
    return [
      `"${LetterBody.plain(q)}"에 맞는 자료를 모아 봤지만 찾지 못했어요.`,
      '',
      '질문을 조금 바꿔 다시 검색해 보세요. 이 요청은 남은 횟수에서 빼지 않았어요.',
    ].join('\n');
  }

  private static item(c: LetterCard): string {
    const when =
      c.starts_on && c.ends_on && c.starts_on !== c.ends_on
        ? ` (${c.starts_on} ~ ${c.ends_on})`
        : c.starts_on || c.ends_on
          ? ` (${c.starts_on ?? c.ends_on})`
          : '';
    return `- **${LetterBody.plain(c.title)}**${when}: ${LetterBody.plain(c.line)} · [${LetterBody.plain(c.source_name)}](${LetterBody.link(c.url)})`;
  }

  /** 링크 주소: 괄호 · 공백을 싸서 마크다운 링크가 끊기지 않게 */
  private static link(url: string): string {
    return url.replace(/[()\s<>]/g, (ch) => encodeURIComponent(ch));
  }

  /** 바깥 글의 마크다운 기호를 지운다 */
  private static plain(text: string): string {
    return text
      .replace(/[\r\n]+/g, ' ')
      .replace(/[*_`#>[\]()<>|~]/g, '')
      .trim();
  }
}
