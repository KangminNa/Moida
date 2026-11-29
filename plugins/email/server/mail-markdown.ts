// 메일 본문의 마크다운 → 메일용 HTML · 읽히는 글 (2026-11-29, 사용자 "md 형태가 아닌 메시지 형태로").
// 라이브러리 없이 메일에 쓰는 만큼만: 제목 · 문단 · 굵게 · 기울임 · 취소선 · 링크 · 목록(점 · 번호) · 인용 · 코드(줄 · 블록) ·
// 표(GFM) · 가로줄 · 줄바꿈. 원문의 HTML 태그는 모두 글자로 이스케이프하고, 링크는 http(s) · mailto만 (그 밖은 글자),
// 그림은 넣지 않는다 (바깥 이미지로 열람을 추적하거나 깨지지 않게: 그림 문법은 링크로). 스타일은 모두 인라인 (메일 앱 호환).

/** 블록 하나 */
type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'rule' };

export class MailMarkdown {
  /** 본문 색 · 흐린 색 · 코드 바탕 (밝은 바탕 기준, 다크 모드 메일 앱이 뒤집어도 읽힌다) */
  static readonly INK = '#1f2328';
  static readonly MUTED = '#59636e';
  static readonly SOFT = '#f3f4f6';
  static readonly LINE = '#e5e7eb';
  private static readonly HOLE = '\u0000';

  private constructor(private readonly accent: string) {}

  /** 마크다운 → 메일용 HTML 조각 (accent: 링크 · 인용 막대 색, #rrggbb) */
  static html(markdown: string, accent: string): string {
    const md = new MailMarkdown(accent);
    return MailMarkdown.blocks(markdown)
      .map((b) => md.block(b))
      .join('\n');
  }

  /** 마크다운 → 기호를 걷은 글 (text/plain 부분). 링크는 "글 (주소)" */
  static text(markdown: string): string {
    const out: string[] = [];
    for (const b of MailMarkdown.blocks(markdown)) {
      if (b.kind === 'heading') out.push(MailMarkdown.plain(b.text));
      else if (b.kind === 'paragraph')
        out.push(b.lines.map((l) => MailMarkdown.plain(l)).join('\n'));
      else if (b.kind === 'list')
        out.push(
          b.items
            .map((i, n) => `${b.ordered ? `${b.start + n}.` : '•'} ${MailMarkdown.plain(i)}`)
            .join('\n'),
        );
      else if (b.kind === 'quote')
        out.push(b.lines.map((l) => `│ ${MailMarkdown.plain(l)}`).join('\n'));
      else if (b.kind === 'code') out.push(b.text);
      else if (b.kind === 'table')
        out.push(
          [b.head, ...b.rows]
            .map((r) => r.map((c) => MailMarkdown.plain(c)).join(' · '))
            .join('\n'),
        );
      else out.push('────────');
    }
    return out.join('\n\n');
  }

  /** 글자를 HTML로 (태그 · 따옴표를 모두 글자로) */
  static escape(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 메일에 거는 주소: http(s) · mailto만. 아니면 null (글자로 남긴다) */
  static safeUrl(raw: string): string | null {
    const url = raw.trim();
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 주소에 제어 문자가 있으면 걸지 않는다
    if (/[\u0000-\u001f\u007f\s]/.test(url)) return null;
    if (/^https?:\/\/[^/]/i.test(url) && URL.canParse(url)) return url;
    if (/^mailto:[^\s@]+@[^\s@]+$/i.test(url)) return url;
    return null;
  }

  // ── 블록 나누기 ──────────────────────────────────────────

  private static blocks(markdown: string): Block[] {
    const lines = markdown
      .split(MailMarkdown.HOLE)
      .join('')
      .replace(/\r\n?/g, '\n')
      .replace(/\t/g, '    ')
      .split('\n');
    const blocks: Block[] = [];
    let i = 0;
    const isList = (l: string) => /^\s{0,8}([-*+]|\d{1,9}[.)])\s+\S/.test(l);
    const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
    const isTableRule = (l: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l);
    const startsBlock = (l: string, next: string | undefined) =>
      /^\s{0,3}(#{1,6}\s|>|```|~~~)/.test(l) ||
      /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l) ||
      isList(l) ||
      (isTableRow(l) && next !== undefined && isTableRule(next));
    while (i < lines.length) {
      const line = lines[i] as string;
      if (!line.trim()) {
        i++;
        continue;
      }
      const fence = /^\s{0,3}(```|~~~)/.exec(line);
      if (fence) {
        const code: string[] = [];
        i++;
        while (i < lines.length && !(lines[i] as string).trim().startsWith(fence[1] as string))
          code.push(lines[i++] as string);
        i++;
        blocks.push({ kind: 'code', text: code.join('\n') });
        continue;
      }
      const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (heading) {
        blocks.push({
          kind: 'heading',
          level: (heading[1] as string).length,
          text: heading[2] ?? '',
        });
        i++;
        continue;
      }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
        blocks.push({ kind: 'rule' });
        i++;
        continue;
      }
      if (/^\s{0,3}>/.test(line)) {
        const quote: string[] = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i] as string))
          quote.push((lines[i++] as string).replace(/^\s{0,3}>\s?/, ''));
        blocks.push({ kind: 'quote', lines: quote.filter((l, n) => l.trim() || n > 0) });
        continue;
      }
      if (isTableRow(line) && i + 1 < lines.length && isTableRule(lines[i + 1] as string)) {
        const cells = (l: string) =>
          l
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((c) => c.trim());
        const head = cells(line);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && isTableRow(lines[i] as string))
          rows.push(cells(lines[i++] as string));
        blocks.push({ kind: 'table', head, rows });
        continue;
      }
      if (isList(line)) {
        const ordered = /^\s*\d/.test(line);
        const start = ordered ? Number(/\d+/.exec(line)?.[0] ?? 1) : 1;
        const items: string[] = [];
        while (i < lines.length) {
          const l = lines[i] as string;
          const item = /^\s{0,8}(?:[-*+]|\d{1,9}[.)])\s+(.*)$/.exec(l);
          if (item && /^\s*\d/.test(l) === ordered) items.push(item[1] ?? '');
          else if (l.trim() && /^\s{2,}\S/.test(l) && items.length > 0 && !isList(l))
            items[items.length - 1] += `\n${l.trim()}`;
          else break;
          i++;
        }
        blocks.push({ kind: 'list', ordered, start, items });
        continue;
      }
      const para: string[] = [];
      while (i < lines.length && (lines[i] as string).trim()) {
        const l = lines[i] as string;
        if (para.length > 0 && startsBlock(l, lines[i + 1])) break;
        para.push(l.trim());
        i++;
      }
      blocks.push({ kind: 'paragraph', lines: para });
    }
    return blocks;
  }

  // ── HTML ───────────────────────────────────────────────

  private block(b: Block): string {
    const text = `margin:0 0 16px;font-size:15px;line-height:1.7;color:${MailMarkdown.INK}`;
    if (b.kind === 'heading') {
      const size = b.level === 1 ? 22 : b.level === 2 ? 19 : 16;
      return `<h${Math.min(b.level, 3)} style="margin:24px 0 12px;font-size:${size}px;line-height:1.4;font-weight:700;color:${MailMarkdown.INK}">${this.inline(b.text)}</h${Math.min(b.level, 3)}>`;
    }
    if (b.kind === 'paragraph')
      return `<p style="${text}">${b.lines.map((l) => this.inline(l)).join('<br>')}</p>`;
    if (b.kind === 'list') {
      const tag = b.ordered ? 'ol' : 'ul';
      const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
      const items = b.items
        .map(
          (i) =>
            `<li style="margin:0 0 6px">${i
              .split('\n')
              .map((l) => this.inline(l))
              .join('<br>')}</li>`,
        )
        .join('');
      return `<${tag}${start} style="${text};padding:0 0 0 22px">${items}</${tag}>`;
    }
    if (b.kind === 'quote')
      return `<blockquote style="margin:0 0 16px;padding:4px 0 4px 14px;border-left:3px solid ${this.accent};color:${MailMarkdown.MUTED};font-size:15px;line-height:1.7">${b.lines.map((l) => this.inline(l)).join('<br>')}</blockquote>`;
    if (b.kind === 'code')
      return `<pre style="margin:0 0 16px;padding:12px 14px;background:${MailMarkdown.SOFT};border-radius:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.6;color:${MailMarkdown.INK};white-space:pre-wrap;word-break:break-word">${MailMarkdown.escape(b.text)}</pre>`;
    if (b.kind === 'table') {
      const cell = (c: string, head: boolean) =>
        `<${head ? 'th' : 'td'} style="padding:8px 10px;border-bottom:1px solid ${MailMarkdown.LINE};text-align:left;vertical-align:top;font-size:14px;line-height:1.5;color:${MailMarkdown.INK}${head ? ';font-weight:700' : ''}">${this.inline(c)}</${head ? 'th' : 'td'}>`;
      const rows = b.rows.map((r) => `<tr>${r.map((c) => cell(c, false)).join('')}</tr>`).join('');
      return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 16px;border-collapse:collapse"><tr>${b.head.map((c) => cell(c, true)).join('')}</tr>${rows}</table>`;
    }
    return `<hr style="margin:24px 0;border:0;border-top:1px solid ${MailMarkdown.LINE}">`;
  }

  /** 줄 안의 서식. 코드 · 링크 · 주소는 자리표(\u0000번호\u0000)로 빼 두고, 남은 글을 이스케이프한 뒤 굵게 · 기울임을 입힌다 */
  private inline(raw: string): string {
    const holes: string[] = [];
    const hole = (html: string) =>
      `${MailMarkdown.HOLE}${holes.push(html) - 1}${MailMarkdown.HOLE}`;
    let s = raw.replace(/`([^`]+)`/g, (_m, code: string) =>
      hole(
        `<code style="padding:1px 5px;background:${MailMarkdown.SOFT};border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px">${MailMarkdown.escape(code)}</code>`,
      ),
    );
    s = s.replace(
      /(!?)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g,
      (_m, image: string, label: string, url: string) => {
        const text = label.trim() || (image ? '그림' : url);
        const safe = MailMarkdown.safeUrl(url);
        if (!safe) return hole(this.emphasis(MailMarkdown.escape(text)));
        return hole(
          this.link(safe, this.emphasis(MailMarkdown.escape(image ? `그림: ${text}` : text))),
        );
      },
    );
    s = s.replace(
      /(^|[\s(（])(https?:\/\/[^\s<>"')\]）]+[^\s<>"')\]）.,!?。、])/g,
      (_m, lead: string, url: string) => {
        const safe = MailMarkdown.safeUrl(url);
        return `${lead}${safe ? hole(this.link(safe, MailMarkdown.escape(url))) : url}`;
      },
    );
    s = this.emphasis(MailMarkdown.escape(s));
    return s.replace(
      new RegExp(`${MailMarkdown.HOLE}(\\d+)${MailMarkdown.HOLE}`, 'g'),
      (_m, n: string) => holes[Number(n)] ?? '',
    );
  }

  /** 이스케이프한 글에 굵게 · 기울임 · 취소선 */
  private emphasis(s: string): string {
    return s
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
      .replace(/__(?=\S)(.+?)(?<=\S)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*(?=\S)([^*]+?)(?<=\S)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_(?=\S)([^_]+?)(?<=\S)_(?![_\w])/g, '$1<em>$2</em>')
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '<s>$1</s>');
  }

  private link(url: string, label: string): string {
    return `<a href="${MailMarkdown.escape(url)}" style="color:${this.accent};text-decoration:underline" target="_blank" rel="noopener">${label}</a>`;
  }

  /** 줄 하나의 기호를 걷는다 (text/plain) */
  private static plain(line: string): string {
    return line
      .replace(/`([^`]+)`/g, '$1')
      .replace(
        /!?\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g,
        (_m, label: string, url: string) => {
          const text = label.trim();
          const safe = MailMarkdown.safeUrl(url);
          if (!safe) return text || url;
          return text && text !== safe ? `${text} (${safe})` : safe;
        },
      )
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '$1')
      .replace(/__(?=\S)(.+?)(?<=\S)__/g, '$1')
      .replace(/(^|[^*\w])\*(?=\S)([^*]+?)(?<=\S)\*(?!\*)/g, '$1$2')
      .replace(/(^|[^_\w])_(?=\S)([^_]+?)(?<=\S)_(?![_\w])/g, '$1$2')
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1');
  }
}
