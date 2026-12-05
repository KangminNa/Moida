import { Injectable } from '@nestjs/common';
import { ExternalFailure, RuleViolation } from '../base/errors';
import { SiteOrigins } from './plugin-context';
import { PluginRegistry } from './plugin-registry';

// 코어가 보내는 구독 소식 (2026-12-04, 검색 구독 메일 · 요청 글, docs/검색.md 13d). 보내는 길은 메일 플러그인의 sendLetter.
// 확인 메일(CodeMail)과 달리 결과를 기다린다: 보내기 줄(deliveries)에 sent · blocked · 실패를 적어야 해서.
// 해지 링크는 이 Moida의 웹 주소(MOIDA_WEB_URL) 위에 만든다: 웹 주소가 없거나 메일 플러그인이 없으면 열지 않는다

/** 보낼 소식 한 통: 해지 길은 웹 주소 뒤의 경로로 받는다 */
export interface LetterOrder {
  readonly to: string;
  readonly subject: string;
  readonly markdown: string;
  /** 해지 화면 경로 (/로 시작) */
  readonly unsubscribePath: string;
  /** 원클릭 해지 경로 (/로 시작, POST) */
  readonly oneClickPath: string;
}

@Injectable()
export class LetterMail {
  constructor(private readonly plugins: PluginRegistry) {}

  /** 보낼 수 있는가 (메일 플러그인 · 웹 주소) */
  ready(): boolean {
    return this.plugins.mailer() !== null && SiteOrigins.fromEnv().web !== null;
  }

  /** 보낼 수 없으면 422 mail_closed */
  assertReady(): void {
    if (!this.ready())
      throw new RuleViolation('지금은 메일을 보낼 수 없어요').because('mail_closed');
  }

  /** 메일 본문에 거는 이 사이트의 주소 (웹 주소가 없으면 422 mail_closed) */
  link(path: string): string {
    const web = SiteOrigins.fromEnv().web;
    if (!web) throw new RuleViolation('지금은 메일을 보낼 수 없어요').because('mail_closed');
    return `${web}${path}`;
  }

  /** 한 통. 한도에 닿으면 'blocked', 메일 서버의 실패는 오류 */
  async send(order: LetterOrder): Promise<'sent' | 'blocked'> {
    const mailer = this.plugins.mailer();
    const web = SiteOrigins.fromEnv().web;
    if (!mailer || !web)
      throw new ExternalFailure('메일을 보낼 수 없어요. 메일 플러그인 설정이 필요해요');
    return mailer.sendLetter({
      to: order.to,
      subject: order.subject,
      markdown: order.markdown,
      unsubscribeUrl: `${web}${order.unsubscribePath}`,
      oneClickUrl: `${web}${order.oneClickPath}`,
    });
  }
}
