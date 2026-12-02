import { BasePlugin, type PluginContext } from '../../../apps/server/src/plugin-api';
import { AppMailRead, AppMailSave, GetAppSend, PostNoticesSwitch } from './app-mail-admin';
import {
  Audience,
  AudienceTool,
  Broadcast,
  DraftAppMail,
  DropApp,
  SendApprovedApp,
  SyncMemberNews,
} from './app-news';
import { AppUsage } from './app-usage';
import { ChatSaidHandler } from './chat-said.handler';
import { CodeMailer } from './code-mailer';
import { DeliverJob } from './deliver.job';
import { ClaimMail, ReportMail } from './delivery';
import { DirectCount, DirectSend } from './direct';
import {
  DraftListMail,
  ListCreate,
  ListRemove,
  ListSave,
  ListsRead,
  ListsTool,
  PersonAdd,
  PersonRemove,
} from './lists';
import { MailTemplate } from './mail-template';
import { DraftNews, DropNews, GetNews, SendApprovedNews, SyncAccountNews } from './news';
import { NoticeMail } from './notice-mail';
import { NoticeSentHandler } from './notice-sent.handler';
import { Notify, NotifyOff, NotifySwitch, SyncMemberNotify } from './notify';
import { ClaimNotify, ReportNotify } from './notify-delivery';
import { PeopleRead, PersonMails } from './people';
import { MoveCancel, PeopleAdd, PeopleMove, PersonRemoveAll } from './people-add';
import { PersonDrop, PersonSet } from './people-admin';
import { PeopleAllRead } from './people-all';
import { MemberNotifyOff, RowRemove, RowResend, RowSet, RowWithdraw } from './people-rows';
import { PrefsRead, PrefsSave } from './prefs';
import { CancelSend, Overview, PostPublished, RemoveSubscriber, StartSend } from './sends';
import { SmtpGateway } from './smtp.gateway';
import { Confirm, Subscribe, Unsubscribe } from './subscriptions';
import { TemplatePreview } from './template-preview';
import { TestAction } from './test.action';
import { MailGate, MailLimits, TakeMail } from './usage';

// 메일 (2026-11-26, 기획서 결정, docs/이메일.md). 메일 서버를 직접 띄우지 않고 메일 회사의 SMTP(465, TLS)로 보낸다.
//   관리자 알림: 코어의 알림이 푸시로 보내기로 정한 것(platform.notice.sent)을 한 통씩
//   자동화 결과: "메일로 받기"를 켠 레시피의 회차 답 · 실패(task.chat.said의 mail)를 관리자에게 (2026-11-27)
//   가입자 소식 메일: 가입 때 동의한 계정에게, 대표가 쓰고 관리자가 승인한 메일 (news.ts, 2026-11-27)
//   회원 알림 메일: 앱 함수가 회원 한 사람에게 (notify.ts, 2026-11-29). 관리자가 켠 앱 · 받기를 켠 회원 · 하루 5개 · 10분 묶음
//   앱 소식 구독: 방문자가 스토어 첫 화면(store.after)에서 신청 → 확인 메일 → 확인. 글이 공개되면 소식이 생기고
//     관리자가 콘솔(일 › 메일 구독)에서 보내기를 누르면 에이전트(deliver, 30초마다)이 하루 상한 안에서 보낸다
//   앱 소식 메일 (2026-12-01, app-news.ts): 앱의 구독자 + 그 앱 소식 받기를 켠 회원에게. 앱 함수의 broadcast는 보낼 준비(관리자가
//     보내기), 에이전트의 mail_app_draft는 결재 email.app.send 승인 뒤. 앱마다 하루 한도 · 보내지 않는 시간대 (원칙 7 그대로)
//   받는 사람 목록 (2026-12-01, lists.ts): 관리자가 콘솔에서 만든 목록(확인한 사람만)에, 에이전트의 mail_list_draft → 같은 결재
//   확인 메일: 코어의 가입 · 비밀번호 다시 정하기 인증코드 (provideMail, 0.14)
//   사용량 (2026-11-27, usage.ts): 모든 메일을 보내기 전에 하루 · 한 달 상한을 보고 센다. 한 통씩 가는 메일은
//     moida.own()으로 takeMail을, 소식 · 확인 메일은 claimMail이 같은 표에서 센다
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
    // 구독 칸은 관리자가 켜야 보이고, 메일을 보낼 수 있어야 받는다
    const open = settings.get('subscriptions') === 'true' && smtp !== null;
    moida.onEvent(NoticeSentHandler.TOPIC, new NoticeSentHandler(smtp, mail, gate));
    moida.onEvent(ChatSaidHandler.TOPIC, new ChatSaidHandler(smtp, mail, gate));
    moida.onEvent('community.app_row.published', new PostPublished(mail?.site ?? null));
    moida.addOperation(new Subscribe(open));
    moida.addOperation(new Confirm());
    moida.addOperation(new Unsubscribe());
    moida.addOperation(new AppUsage());
    moida.addOperation(new Overview(smtp !== null, open, limits));
    moida.addOperation(new RemoveSubscriber());
    moida.addOperation(new StartSend());
    moida.addOperation(new CancelSend());
    moida.addOperation(new ClaimMail(limits));
    moida.addOperation(new ReportMail());
    moida.addOperation(new TakeMail(limits));
    moida.every('30s', new DeliverJob(smtp, mail));
    // 가입자 소식 메일 (2026-11-27): 동의 맞추기 → 대표의 초안 → 결재 email.news.send → 승인되면 대기열
    moida.onEvent('community.account.news', new SyncAccountNews());
    moida.addOperation(new DraftNews());
    moida.addOperation(new GetNews(template, site));
    moida.addOperation(new TemplatePreview(template, site, NoticeMail.isForeign(site, origins)));
    moida.onEvent('task.approval.granted', new SendApprovedNews());
    for (const closed of ['rejected', 'revision_requested', 'cancelled'])
      moida.onEvent(`task.approval.${closed}`, new DropNews());
    // 회원 한 사람 알림 메일 (2026-11-29, 원칙 7의 예외): 앱 함수의 notify → 관리자가 켠 앱 · 받기를 켠 회원만 → 10분 묶어 한 통
    moida.onEvent('community.member.notify', new SyncMemberNotify());
    moida.addOperation(new Notify());
    moida.addOperation(new NotifySwitch());
    moida.addOperation(new NotifyOff());
    moida.addOperation(new ClaimNotify(limits));
    moida.addOperation(new ReportNotify());
    // 앱 소식 메일 (2026-12-01): 회원 동의 맞추기 → 함수의 broadcast(ready) · 에이전트의 초안(draft → 결재 email.app.send)
    moida.onEvent('community.member.news', new SyncMemberNews());
    moida.addOperation(new Audience());
    moida.addOperation(new Broadcast());
    moida.addOperation(new AudienceTool());
    moida.addOperation(new DraftAppMail());
    moida.addOperation(new AppMailRead());
    moida.addOperation(new AppMailSave());
    moida.addOperation(new PostNoticesSwitch());
    moida.addOperation(new GetAppSend(template, site));
    moida.onEvent('task.approval.granted', new SendApprovedApp());
    for (const closed of ['rejected', 'revision_requested', 'cancelled'])
      moida.onEvent(`task.approval.${closed}`, new DropApp());
    // 받는 사람 목록 (2026-12-01, lists.ts): 관리자가 목록 · 사람을 넣고(확인 메일) 에이전트는 이름 · 수만 보고 초안 → 결재 email.app.send
    moida.addOperation(new ListsRead());
    moida.addOperation(new ListCreate());
    moida.addOperation(new ListSave());
    moida.addOperation(new ListRemove());
    moida.addOperation(new PersonAdd());
    moida.addOperation(new PersonRemove());
    moida.addOperation(new ListsTool());
    moida.addOperation(new DraftListMail());
    // 앱 관리 › 구독자 탭 (2026-12-01, people.ts): 받는 사람 목록 · 받는 것 끄기(켜기는 그 사람의 확인) · 삭제 · 직접 보내기
    moida.addOperation(new PeopleRead());
    moida.addOperation(new PersonMails());
    moida.addOperation(new PersonSet());
    moida.addOperation(new PersonDrop());
    moida.addOperation(new DirectCount());
    moida.addOperation(new DirectSend(mail?.site ?? null));
    // 메일 알림 › 사람 탭 (2026-12-01, people-all.ts): 모든 앱 · 목록의 구독자 · 회원을 사람마다. 더하기 · 주소 바꾸기는 확인 메일
    moida.addOperation(new PeopleAllRead());
    moida.addOperation(new PeopleAdd());
    moida.addOperation(new PeopleMove());
    moida.addOperation(new MoveCancel());
    moida.addOperation(new PersonRemoveAll());
    moida.addOperation(new RowSet());
    moida.addOperation(new RowRemove());
    moida.addOperation(new RowResend());
    moida.addOperation(new RowWithdraw());
    moida.addOperation(new MemberNotifyOff());
    moida.addOperation(new PrefsRead());
    moida.addOperation(new PrefsSave());
    moida.addAction('test', new TestAction(smtp, mail, gate, NoticeMail.isForeign(site, origins)));
    // 코어의 확인 메일 (가입 · 비밀번호 다시 정하기의 인증코드): 보낼 수 있을 때만 길을 연다
    if (smtp && mail) moida.provideMail(new CodeMailer(smtp, mail.from, gate, template));
  }
}
