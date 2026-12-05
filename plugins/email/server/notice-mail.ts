import type { SiteOrigins } from '../../../apps/server/src/plugin-api';
import { MailMessage } from './mail-message';
import { type MailParts, MailTemplate } from './mail-template';

// 관리자에게 가는 알림 메일의 모양 (2026-11-26). 메일 회사를 거치므로 제목과 콘솔 링크만 싣고,
// 본문은 관리자가 "알림 본문도 싣기"를 켰을 때만. 승인 단추는 두지 않는다 (승인은 콘솔에서, 원칙 7).
// 2026-11-29: 모든 메일을 템플릿(MailTemplate)에 담아 HTML + 글자로 보낸다. 본문의 마크다운은 메일 서식으로 그려진다
export class NoticeMail {
  /** 보내는 사람 이름 */
  static readonly NAME = 'Moida';

  constructor(
    /** 보내는 계정 */
    readonly from: string,
    /** 받는 관리자 (비우면 보내는 계정) */
    readonly to: string,
    /** 콘솔 링크의 앞부분 (https://…, 끝의 / 없음) */
    readonly site: string,
    /** 알림 본문도 싣는가 */
    readonly detail: boolean,
    /** 메일 틀 (머리 이름 · 강조색 · 바닥글) */
    readonly template: MailTemplate = MailTemplate.DEFAULT,
  ) {}

  /**
   * 설정 칸에서. 보내는 계정 · 받는 주소의 모양이 틀리면 null (보내지 않는다).
   * fallback: 바깥 주소를 비웠을 때 쓰는 이 Moida의 웹 주소 (moida.site().web, 2026-11-29)
   */
  static of(
    settings: { get(key: string): string | undefined },
    fallback: string | null = null,
  ): NoticeMail | null {
    const from = (settings.get('user') ?? '').trim();
    const to = (settings.get('to') ?? '').trim() || from;
    const site = NoticeMail.siteOf(settings, fallback);
    if (!MailMessage.isAddress(from) || !MailMessage.isAddress(to)) return null;
    if (!site) return null;
    return new NoticeMail(
      from,
      to,
      site,
      settings.get('detail') === 'true',
      MailTemplate.of(settings),
    );
  }

  /** 링크의 앞부분 (https://호스트, 끝의 / 없음): 설정의 바깥 주소, 비었으면 fallback(이 Moida의 웹 주소). 틀리면 '' */
  static siteOf(
    settings: { get(key: string): string | undefined },
    fallback: string | null = null,
  ): string {
    const site = ((settings.get('siteUrl') ?? '').trim() || (fallback ?? '')).replace(/\/+$/, '');
    return /^https?:\/\/[^/\s]+$/.test(site) ? site : '';
  }

  /**
   * 링크의 호스트가 이 Moida의 웹 주소와 다른가 (2026-11-29, 메일 서버 주소를 넣어 구독 확인이
   * 404로 가던 것). 경고만 하고 막지 않는다: 다른 도메인으로 운영할 수도 있다. 배포 주소를 모르면 false
   */
  static isForeign(site: string, origins: SiteOrigins): boolean {
    return site !== '' && origins.web !== null && !origins.owns(site);
  }

  /** 템플릿 설정 화면의 미리 보기: 서식을 두루 쓴 소식 한 통 */
  static sample(site: string): MailParts {
    return {
      markdown: [
        '## 이번 주 소식',
        '',
        '새로 연 **카페 지도**에 서울 · 근교 카페 56곳을 담았어요.',
        '',
        '- 지역 · 분위기로 거르기',
        '- 카페마다 [출처 링크](https://moida.example)',
        '',
        '> 다음 주에는 강남권 카페를 더해요.',
      ].join('\n'),
      legal: [{ text: `보낸 곳: ${site || 'https://moida.example'}` }],
    };
  }

  /** 알림 하나의 메일. 링크는 이 Moida 안의 경로만 (아니면 콘솔 첫 화면) */
  notice(title: string, body: string, link: string): MailMessage {
    const path = /^\/(?!\/)[^\s]*$/.test(link) ? link : '/admin';
    return this.message(this.to, `[Moida] ${title}`, this.template, {
      title,
      markdown: this.detail && body ? body : undefined,
      buttons: [{ label: '콘솔에서 보기', url: `${this.site}${path}` }],
      notes: ['알림 설정은 콘솔 › 설정 › 알림에서 바꿔요.'],
    });
  }

  /**
   * 자동화 회차의 답 · 실패 (2026-11-27, 메일로 받기를 켠 레시피만). 답은 앞부분(코어가 자른 3500자)을 싣고
   * 전체 · 결과물은 대화와 정리한 HTML 링크로. chatId는 UUID만 (아니면 콘솔 첫 화면)
   */
  answer(chatId: string, title: string, failed: boolean, text: string): MailMessage {
    const name = title.trim() || '자동화';
    const chat = /^[0-9a-f-]{36}$/i.test(chatId) ? `/admin/chats/${chatId}` : '/admin';
    const subject = failed ? `[Moida] 못 했어요 · ${name}` : `[Moida] ${name}`;
    return this.message(this.to, subject, this.template, {
      title: failed ? `못 했어요 · ${name}` : name,
      markdown: text,
      buttons: [
        ...(failed ? [] : [{ label: '정리한 HTML 보기', url: `${this.site}${chat}/report` }]),
        { label: '대화 열기', url: `${this.site}${chat}` },
      ],
      notes: ['이 메일은 자동화의 "메일로 받기"를 켜서 왔어요. 끄려면 콘솔 › 자동화에서 바꿔요.'],
    });
  }

  /** 설정을 마친 뒤 확인하는 메일 (지금 템플릿 그대로) */
  test(): MailMessage {
    return this.message(this.to, '[Moida] 테스트 메일', this.template, {
      title: '테스트 메일',
      markdown: '이 메일이 보이면 알림 메일 설정을 마쳤어요. 보내는 메일은 모두 이 모양이에요.',
      buttons: [{ label: '콘솔 열기', url: `${this.site}/admin` }],
    });
  }

  private message(
    to: string,
    subject: string,
    template: MailTemplate,
    parts: MailParts,
  ): MailMessage {
    return new MailMessage(
      this.from,
      to,
      subject,
      template.text(parts),
      [],
      template.html(subject, parts),
    );
  }
}
