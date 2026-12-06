import { BasePlugin, type PluginContext } from '../../../apps/server/src/plugin-api';
import { ChatSaidHandler } from './chat-said.handler';
import { CodeMailer } from './code-mailer';
import { MailTemplate } from './mail-template';
import { NoticeMail } from './notice-mail';
import { NoticeSentHandler } from './notice-sent.handler';
import { SmtpGateway } from './smtp.gateway';
import { TemplatePreview } from './template-preview';
import { TestAction } from './test.action';
import { MailGate, MailLimits, Overview, TakeMail } from './usage';

// 메일 (2026-11-26, 기획서 결정, docs/이메일.md). 메일 서버를 직접 띄우지 않고 메일 회사의 SMTP(465, TLS)로 보낸다.
//   관리자 알림: 코어의 알림이 푸시로 보내기로 정한 것(platform.notice.sent)을 한 통씩
//   자동화 결과: "메일로 받기"를 켠 레시피의 회차 답 · 실패(task.chat.said의 mail)를 관리자에게 (2026-11-27)
//   코어의 메일 (provideMail): 확인 메일(인증코드)과 검색 구독 소식(letter, Moida 3 S5)
//   사용량 (2026-11-27, usage.ts): 모든 메일을 보내기 전에 하루 · 한 달 상한을 보고 센다 (moida.own()으로 takeMail)
//   앱 소식 구독 · 가입자 소식 · 회원 알림 · 앱 소식 · 받는 사람 목록은 2026-12-05(S9)에 앱과 함께 없앴다 (표와 기록은 남는다)
export default class EmailPlugin extends BasePlugin {
  static readonly DAILY_MAX = 300;

  register(moida: PluginContext): void {
    const settings = moida.settings();
    // 링크의 앞부분 (2026-11-29): 설정의 바깥 주소, 비우면 이 Moida의 웹 주소
    const origins = moida.site();
    const mail = NoticeMail.of(settings, origins.web);
    // 메일 틀 (2026-11-29): 모든 메일 · 미리 보기가 같은 틀을 쓴다
    const template = MailTemplate.of(settings);
    const site = NoticeMail.siteOf(settings, origins.web);
    const password = settings.get('password') ?? '';
    const port = Number(settings.get('port') || 465);
    const host = SmtpGateway.hostOf(settings.get('host') ?? '');
    const smtp =
      mail && password && Number.isInteger(port) && port > 0 && port < 65536
        ? new SmtpGateway(host, port, mail.from, password)
        : null;
    const limits = new MailLimits(
      MailLimits.count(settings.get('dailyMax'), EmailPlugin.DAILY_MAX),
      MailLimits.count(settings.get('monthlyMax'), 0),
    );
    const gate = new MailGate(moida.own());
    moida.onEvent(NoticeSentHandler.TOPIC, new NoticeSentHandler(smtp, mail, gate));
    moida.onEvent(ChatSaidHandler.TOPIC, new ChatSaidHandler(smtp, mail, gate));
    moida.addOperation(new Overview(smtp !== null, limits));
    moida.addOperation(new TakeMail(limits));
    moida.addOperation(new TemplatePreview(settings, site, NoticeMail.isForeign(site, origins)));
    moida.addAction('test', new TestAction(smtp, mail, gate, NoticeMail.isForeign(site, origins)));
    // 코어의 확인 메일 (가입 · 비밀번호 다시 정하기의 인증코드): 보낼 수 있을 때만 길을 연다
    if (smtp && mail) moida.provideMail(new CodeMailer(smtp, mail.from, gate, template));
  }
}
