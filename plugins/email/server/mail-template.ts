import { MailMarkdown } from './mail-markdown';

// 메일 템플릿 (2026-11-29, 사용자 "템플릿 설정하는 거랑 글 보낼 때 md 형태가 아닌 메시지 형태로").
// 모든 메일이 같은 틀에 담긴다: 머리(이름) · 제목 · 본문(마크다운을 메일용 HTML로) · 코드 · 단추 · 작은 안내 ·
// 바닥글(관리자 문구) · 법이 요구하는 줄(광고 표시 · 보낸 곳 · 수신 거부, 관리자가 지울 수 없다).
// 관리자는 설정 › 플러그인 › email에서 머리 이름 · 강조색 · 바닥글을 정한다. 앱 소식은 머리 이름 자리에 앱 이름.
// HTML은 표 레이아웃 · 인라인 스타일 · 폭 600px (메일 앱 호환), 글자 part(text/plain)도 같은 내용으로 함께 만든다.

/** 단추 하나 (주소는 http(s) · mailto만, 아니면 빠진다) */
type MailButton = { label: string; url: string };
/** 바닥의 법 · 해지 줄 (url이 있으면 링크) */
type MailLegal = { text: string; url?: string };
/** 메일 한 통의 내용 */
export type MailParts = {
  title?: string;
  /** 본문 (마크다운) */
  markdown?: string;
  /** 크게 보일 인증코드 */
  code?: string;
  /** 본문 아래 인용처럼 보일 글자 (새 글 소식의 요약). 마크다운으로 읽지 않는다 */
  lead?: string;
  buttons?: readonly MailButton[];
  /** 본문 아래 작은 안내 (글자) */
  notes?: readonly string[];
  legal?: readonly MailLegal[];
};

export class MailTemplate {
  /** 기본 강조색 (콘솔 테마 B의 --accent) */
  static readonly ACCENT = '#4f5bd5';
  static readonly NAME = 'Moida';
  private static readonly FONT =
    "Pretendard,-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Segoe UI',sans-serif";
  private static readonly PAGE = '#f3f4f6';
  /** 바닥글 한도 (줄 · 글자) */
  private static readonly FOOTER_LINES = 5;
  private static readonly FOOTER_MAX = 300;
  static readonly DEFAULT = new MailTemplate(MailTemplate.NAME, MailTemplate.ACCENT, '');

  constructor(
    /** 머리의 이름 */
    readonly name: string,
    /** 강조색 (#rrggbb) */
    readonly color: string,
    /** 바닥글 (글자, 여러 줄이면 줄마다. 비면 없음) */
    readonly footer: string,
  ) {}

  /** 설정 칸에서. 틀린 색은 기본색, 이름이 비면 Moida */
  static of(settings: { get(key: string): string | undefined }): MailTemplate {
    const name = MailTemplate.oneLine(settings.get('templateName') ?? '').slice(0, 60);
    const color = (settings.get('templateColor') ?? '').trim().toLowerCase();
    const footer = MailTemplate.lines(settings.get('templateFooter') ?? '');
    return new MailTemplate(
      name || MailTemplate.NAME,
      /^#[0-9a-f]{6}$/.test(color) ? color : MailTemplate.ACCENT,
      footer,
    );
  }

  /** 머리 이름만 바꾼 틀 (앱 소식 · 앱 인증코드: 앱 이름) */
  named(name: string): MailTemplate {
    const clean = MailTemplate.oneLine(name).slice(0, 60);
    return clean ? new MailTemplate(clean, this.color, this.footer) : this;
  }

  /** 글자 part */
  text(parts: MailParts): string {
    const blocks: string[] = [];
    if (parts.title) blocks.push(parts.title);
    if (parts.code) blocks.push(parts.code);
    if (parts.markdown) blocks.push(MailMarkdown.text(parts.markdown));
    if (parts.lead) blocks.push(parts.lead);
    const buttons = MailTemplate.buttons(parts);
    if (buttons.length > 0) blocks.push(buttons.map((b) => `${b.label}: ${b.url}`).join('\n'));
    if (parts.notes?.length) blocks.push(parts.notes.join('\n'));
    const bottom = [
      ...(this.footer ? [this.footer] : []),
      ...(parts.legal ?? []).map((l) => (l.url ? `${l.text}: ${l.url}` : l.text)),
    ];
    if (bottom.length > 0) blocks.push(['---', ...bottom].join('\n'));
    return blocks.join('\n\n');
  }

  /** HTML part (문서 하나) */
  html(subject: string, parts: MailParts): string {
    const e = MailMarkdown.escape;
    const ink = MailMarkdown.INK;
    const muted = MailMarkdown.MUTED;
    const body: string[] = [];
    if (parts.title)
      body.push(
        `<h1 style="margin:0 0 20px;font-size:22px;line-height:1.4;font-weight:700;color:${ink}">${e(parts.title)}</h1>`,
      );
    if (parts.code)
      body.push(
        `<div style="margin:0 0 20px;padding:18px 0;background:${MailMarkdown.SOFT};border-radius:10px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:${ink}">${e(parts.code)}</div>`,
      );
    if (parts.markdown) body.push(MailMarkdown.html(parts.markdown, this.color));
    if (parts.lead)
      body.push(
        `<p style="margin:0 0 20px;padding:2px 0 2px 14px;border-left:3px solid ${this.color};font-size:15px;line-height:1.7;color:${muted}">${e(parts.lead)}</p>`,
      );
    const buttons = MailTemplate.buttons(parts);
    if (buttons.length > 0)
      body.push(
        `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 16px"><tr>${buttons
          .map((b, i) =>
            i === 0
              ? `<td style="padding:0 8px 8px 0"><a href="${e(b.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;background:${this.color};border-radius:8px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none">${e(b.label)}</a></td>`
              : `<td style="padding:0 8px 8px 0"><a href="${e(b.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 14px;color:${this.color};font-size:15px;font-weight:700;text-decoration:none">${e(b.label)}</a></td>`,
          )
          .join('')}</tr></table>`,
      );
    if (parts.notes?.length)
      body.push(
        `<p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:${muted}">${parts.notes.map((n) => e(n)).join('<br>')}</p>`,
      );
    const bottom = [
      ...(this.footer ? [this.footer.split('\n').map(e).join('<br>')] : []),
      ...(parts.legal ?? []).map((l) => {
        const url = l.url ? MailMarkdown.safeUrl(l.url) : null;
        return url
          ? `<a href="${e(url)}" target="_blank" rel="noopener" style="color:${muted};text-decoration:underline">${e(l.text)}</a>`
          : e(l.text);
      }),
    ];
    const preheader = (parts.lead || MailMarkdown.text(parts.markdown ?? parts.title ?? ''))
      .replace(/\s+/g, ' ')
      .slice(0, 110);
    return [
      '<!doctype html>',
      '<html lang="ko"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">',
      `<title>${e(subject)}</title></head>`,
      `<body style="margin:0;padding:0;background:${MailTemplate.PAGE};font-family:${MailTemplate.FONT};-webkit-text-size-adjust:100%">`,
      `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${e(preheader)}</div>`,
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MailTemplate.PAGE}"><tr><td align="center" style="padding:28px 12px">`,
      '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:12px">',
      `<tr><td style="padding:18px 28px;border-top:4px solid ${this.color};border-radius:12px 12px 0 0;border-bottom:1px solid ${MailMarkdown.LINE};font-family:${MailTemplate.FONT};font-size:16px;font-weight:700;color:${ink}">${e(this.name)}</td></tr>`,
      `<tr><td style="padding:28px;font-family:${MailTemplate.FONT};word-break:keep-all;overflow-wrap:anywhere">${body.join('\n')}</td></tr>`,
      '</table>',
      bottom.length > 0
        ? `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px"><tr><td style="padding:16px 28px;font-family:${MailTemplate.FONT};font-size:12px;line-height:1.7;color:${muted}">${bottom.join('<br>')}</td></tr></table>`
        : '',
      '</td></tr></table></body></html>',
    ].join('\n');
  }

  /** 걸 수 있는 단추만 */
  private static buttons(parts: MailParts): MailButton[] {
    return (parts.buttons ?? []).flatMap((b) => {
      const url = MailMarkdown.safeUrl(b.url);
      return url ? [{ label: b.label, url }] : [];
    });
  }

  /** 바닥글: 줄은 살리고(5줄 · 300자까지) 줄마다 제어 문자를 공백으로, 빈 줄은 뺀다 */
  private static lines(value: string): string {
    return value
      .split(/\r?\n/)
      .map((l) => MailTemplate.oneLine(l))
      .filter((l) => l.length > 0)
      .slice(0, MailTemplate.FOOTER_LINES)
      .join('\n')
      .slice(0, MailTemplate.FOOTER_MAX);
  }

  private static oneLine(value: string): string {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 설정 글의 줄바꿈 · 제어 문자를 공백으로
    return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  }
}
