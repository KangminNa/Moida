// 받은 HTML을 AI가 읽을 글자로 (read_url). 그리지 않고 글자만 남긴다: 스크립트 · 스타일 · 그림은 버리고
// 문단 · 줄 바꿈만 살린다. 라이브러리 없이 하는 만큼이라 모양이 복잡한 페이지는 글자가 섞일 수 있다.
// biome-ignore lint/complexity/noStaticOnlyClass: 글자 바꾸기 묶음. 상태가 없다 (FileSniff와 같은 모양)
export class HtmlText {
  /** 메타 태그를 찾는 앞부분 (<head>는 보통 이 안에 있다) */
  private static readonly HEAD_MAX = 65_536;
  /** 통째로 버리는 태그 */
  private static readonly DROP = new Set(
    'script style noscript svg template iframe object canvas head title'.split(' '),
  );
  /** 만나면 줄을 바꾸는 태그 */
  private static readonly BREAK = new Set(
    'p div section article header footer main aside nav li ul ol tr table h1 h2 h3 h4 h5 h6 br hr blockquote pre dd dt figcaption'.split(
      ' ',
    ),
  );
  private static readonly NAMED: Readonly<Record<string, string>> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    middot: '·',
    hellip: '…',
    ndash: '–',
    mdash: '—',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    copy: '©',
  };

  /** <title>의 글자 (없으면 빈 글자) */
  static title(html: string): string {
    const open = html.search(/<title\b/i);
    const start = open < 0 ? -1 : html.indexOf('>', open);
    if (start < 0) return '';
    const rest = html.slice(start + 1);
    const end = rest.search(/<\/title>/i);
    if (end < 0) return '';
    return HtmlText.decode(HtmlText.strip(rest.slice(0, end)))
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** 본문 글자. 빈 줄은 하나로 줄인다 */
  static body(html: string): string {
    return HtmlText.decode(HtmlText.strip(html))
      .replace(/[ \t\f\v\u00a0]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * 태그를 뺀 글자. 앞에서 뒤로 한 번만 훑는다: 정규식으로 태그마다 끝을 찾으면 닫히지 않은 `<`가 이어진 페이지에서
   * 걸리는 시간이 길이의 제곱으로 늘어 서버가 멈춘다. 뒤에 없다고 안 끝(gone)은 다시 찾지 않는다
   */
  private static strip(html: string): string {
    const out: string[] = [];
    const gone = new Set<string>();
    const after = (name: string, end: RegExp, from: number): number => {
      if (gone.has(name)) return -1;
      end.lastIndex = from;
      if (end.test(html)) return end.lastIndex;
      gone.add(name);
      return -1;
    };
    let at = 0;
    while (at < html.length) {
      const open = html.indexOf('<', at);
      const close = open < 0 ? -1 : html.indexOf('>', open + 1);
      if (close < 0) break;
      out.push(html.slice(at, open));
      const tag = /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(open, open + 16));
      const name = tag?.[2]?.toLowerCase() ?? '';
      let next = -1;
      if (html.startsWith('<!--', open)) next = after('!--', /-->/g, open + 4);
      else if (tag?.[1] === '' && HtmlText.DROP.has(name))
        next = after(name, new RegExp(`</${name}\\s*>`, 'gi'), close + 1);
      if (next < 0 && HtmlText.BREAK.has(name)) out.push('\n');
      at = next < 0 ? close + 1 : next;
    }
    out.push(html.slice(at));
    return out.join('');
  }

  /**
   * <meta property|name="…" content="…"> 가운데 names 차례로 처음 찾은 값 (링크 미리보기, 2026-11-21: og:site_name · og:description ·
   * og:image). 한 줄로 다듬는다. 앞부분(HEAD_MAX)만 본다. 없으면 빈 글자
   */
  static meta(html: string, names: readonly string[]): string {
    const head = html.slice(0, HtmlText.HEAD_MAX);
    const tags: string[] = [];
    for (let at = 0; ; ) {
      const open = head.slice(at).search(/<meta\b/i);
      const close = open < 0 ? -1 : head.indexOf('>', at + open);
      if (close < 0) break;
      tags.push(head.slice(at + open, close + 1));
      at = close + 1;
    }
    for (const name of names)
      for (const tag of tags) {
        const key = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
        if (key !== name) continue;
        const found = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
        const value = HtmlText.decode(found?.[1] ?? found?.[2] ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        if (value) return value;
      }
    return '';
  }

  /** HTML 앞부분의 <meta charset> (머리글에 없을 때) */
  static metaCharset(head: string): string | null {
    const found = /<meta[^>]+charset=["']?\s*([\w-]+)/i.exec(head);
    return found?.[1]?.toLowerCase() ?? null;
  }

  private static decode(text: string): string {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const n =
          code[1] === 'x' || code[1] === 'X'
            ? Number.parseInt(code.slice(2), 16)
            : Number(code.slice(1));
        return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      }
      return HtmlText.NAMED[code.toLowerCase()] ?? whole;
    });
  }
}
