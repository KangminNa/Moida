import { BaseMailer, TooManyRequests } from '../../../apps/server/src/plugin-api';
import { MailMessage } from './mail-message';
import type { MailTemplate } from './mail-template';
import { NoticeMail } from './notice-mail';
import type { SmtpGateway } from './smtp.gateway';
import type { MailGate } from './usage';

// 코어의 확인 메일(가입 · 비밀번호 다시 정하기의 인증코드)을 이 SMTP로 보낸다 (플러그인 API 0.14, 2026-11-26).
// 글은 코어가 정하고, 여기서는 보내는 계정 · 메일 모양만 붙인다. 보내기 전에 메일 사용량(email.usage)의 한도를 본다
// (2026-11-27): 인증코드는 하루 · 한 달 상한을 끝까지 쓸 수 있고(여러 명에게 가는 소식은 80%까지), 닿으면 보내지 않는다.
// 2026-11-29: 템플릿에 담아 코드를 크게 보인다. 코어의 글은 "<무엇> 인증코드: 123456" 첫 줄 + 안내 줄이고,
// 제목이 "[앱] …"이면 머리 이름은 그 앱. 코드를 찾지 못하면 글 전체를 본문으로
export class CodeMailer extends BaseMailer {
  constructor(
    private readonly smtp: SmtpGateway,
    private readonly from: string,
    private readonly gate: MailGate,
    private readonly template: MailTemplate,
  ) {
    super();
  }

  /** 코어의 글 → 메일 한 통 */
  message(to: string, subject: string, text: string): MailMessage {
    const [first = '', ...rest] = text.split('\n');
    const found = /^(.*?)\s*:\s*(\d{4,10})\s*$/.exec(first.trim());
    const app = /^\[([^\]]{1,60})\]/.exec(subject)?.[1];
    const template = app ? this.template.named(app) : this.template;
    const parts = found
      ? { title: found[1], code: found[2], notes: rest.map((l) => l.trim()).filter(Boolean) }
      : {
          notes: text
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean),
        };
    return new MailMessage(
      this.from,
      to,
      subject,
      template.text(parts),
      [],
      template.html(subject, parts),
    );
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    if (!(await this.gate.take('code')))
      throw new TooManyRequests('메일 한도에 닿아 확인 메일을 보내지 못했어요');
    await this.smtp.send(this.message(to, subject, text), NoticeMail.NAME, new Date());
  }
}
