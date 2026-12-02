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
   * 링크의 호스트가 이 Moida의 웹 주소 · 공통 앱 도메인 어느 것과도 다른가 (2026-11-29, 메일 서버 주소를 넣어 구독 확인이
   * 404로 가던 것). 경고만 하고 막지 않는다: 다른 도메인으로 운영할 수도 있다. 배포 주소를 모르면 false
   */
  static isForeign(site: string, origins: SiteOrigins): boolean {
    return site !== '' && (origins.web !== null || origins.apps !== null) && !origins.owns(site);
  }

  /**
   * 가입자 소식 메일의 내용 (2026-11-27): 대표가 쓴 마크다운 본문 + 광고성 정보의 표시(정보통신망법 제50조):
   * 보낸 곳, 수신 거부 링크. 바닥의 이 줄들은 템플릿 바닥글과 따로 늘 붙는다 (승인 화면의 미리 보기도 이것을 그린다)
   */
  static newsParts(site: string, token: string, body: string): MailParts {
    return {
      markdown: body,
      legal: [
        { text: `가입할 때 소식 메일 받기에 동의해서 보내는 메일이에요. 보낸 곳: ${site}` },
        { text: '수신 거부', url: `${site}/store?mail=unsubscribe&token=${token}` },
      ],
    };
  }

  /**
   * 회원 한 사람 알림 메일의 내용 (2026-11-29): 앱이 보낸 알림들(제목 · 짧은 마크다운 본문)을 차례로.
   * 앱 이름과 해지 링크는 늘 붙는다 (앱 코드가 지울 수 없다)
   */
  static notifyParts(
    site: string,
    token: string,
    app: string,
    notes: readonly { subject: string; body: string }[],
  ): MailParts {
    const one = notes.length === 1 ? notes[0] : undefined;
    const markdown = one
      ? one.body
      : notes.map((n) => `### ${n.subject.replace(/^#+\s*/, '')}\n\n${n.body}`).join('\n\n');
    return {
      title: one ? one.subject : `${app} 알림 ${notes.length}개`,
      markdown,
      legal: [
        { text: `${app}의 알림 메일 받기를 켜서 보내는 메일이에요. 보낸 곳: ${site}` },
        { text: '알림 메일 그만 받기', url: `${site}/store?mail=notify-off&token=${token}` },
      ],
    };
  }

  /**
   * 앱 소식 메일의 내용 (2026-12-01): 함수 · 에이전트가 쓰고 사람이 정한 마크다운 본문 + 보낸 까닭 · 보낸 곳 · 그만 받기 링크.
   * 구독자의 링크는 구독 해지, 회원의 링크는 그 앱 소식 받기 끄기 (같은 열쇠 길, 서버가 줄의 종류로 나눈다)
   */
  static appParts(
    site: string,
    token: string,
    app: string,
    body: string,
    prefs = false,
  ): MailParts {
    return {
      markdown: body,
      legal: [
        { text: `${app}의 소식 받기를 신청해서 보내는 메일이에요. 보낸 곳: ${site}` },
        ...(prefs ? [NoticeMail.prefsLink(site, token)] : []),
        { text: '그만 받기', url: `${site}/store?mail=unsubscribe&token=${token}` },
      ],
    };
  }

  /** 받는 것 바꾸기 화면의 링크 (2026-12-01 구독자 탭): 앱마다 새 글 소식 · 앱 소식을 본인이 켜고 끈다 */
  static prefsLink(site: string, token: string): { text: string; url: string } {
    return { text: '받는 것 바꾸기', url: `${site}/store?mail=prefs&token=${token}` };
  }

  /** 템플릿 설정 화면의 미리 보기: 서식을 두루 쓴 소식 한 통 */
  static sample(site: string): MailParts {
    return NoticeMail.newsParts(
      site || 'https://moida.example',
      'preview',
      [
        '## 이번 주 소식',
        '',
        '새로 연 **카페 지도**에 서울 · 근교 카페 56곳을 담았어요.',
        '',
        '- 지역 · 분위기로 거르기',
        '- 카페마다 [출처 링크](https://moida.example)',
        '',
        '> 다음 주에는 강남권 카페를 더해요.',
      ].join('\n'),
    );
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

  /** 구독 확인 메일 (두 번 확인): 스토어 화면의 확인 단추로 가는 링크. 신청하지 않았으면 무시하면 7일 뒤 지워진다 */
  confirm(address: string, token: string, apps: readonly string[]): MailMessage {
    const names = apps.join(', ');
    return this.message(address, `[${names}] 구독 확인`, this.template.named(names), {
      title: '구독 확인',
      markdown: `${names}의 새 글을 메일로 받으려면 아래 단추로 구독을 확인해 주세요.`,
      buttons: [{ label: '구독 확인', url: `${this.site}/store?mail=confirm&token=${token}` }],
      notes: ['신청하지 않았다면 이 메일을 무시하세요. 확인하지 않은 신청은 7일 뒤 지워져요.'],
    });
  }

  /**
   * 받는 사람 목록의 확인 메일 (2026-12-01): 관리자가 목록(예: 운영팀)에 이 주소를 넣었다. 확인해야 그 목록의 메일을 받는다.
   * 링크는 방문자 구독과 같은 확인 화면. 확인하지 않으면 7일 뒤 지워진다
   */
  listConfirm(address: string, token: string, list: string): MailMessage {
    return this.message(address, `[${list}] 메일 받기 확인`, this.template.named(list), {
      title: '메일 받기 확인',
      markdown: `${this.site}의 관리자가 이 주소를 "${list}" 받는 사람 목록에 넣었어요. 이 목록의 메일을 받으려면 아래 단추로 확인해 주세요.`,
      buttons: [{ label: '받기 확인', url: `${this.site}/store?mail=confirm&token=${token}` }],
      notes: [
        '모르는 일이면 이 메일을 무시하세요. 확인하지 않으면 메일이 가지 않고 7일 뒤 지워져요.',
      ],
    });
  }

  /**
   * 받는 것 켜기 확인 (2026-12-01 구독자 탭): 관리자가 이 사람의 받는 것(새 글 소식 · 앱 소식)을 켜자고 했다.
   * 메일의 단추는 받는 것 바꾸기 화면으로 가고, 그 사람이 골라야 켜진다 (원칙 7 · 8: 관리자가 대신 동의하지 않는다)
   */
  ask(address: string, token: string, app: string, asked: readonly string[]): MailMessage {
    const what = asked.map((a) => (a === 'posts' ? '새 글 소식' : '앱 소식')).join(' · ');
    return this.message(address, `[${app}] ${what} 받기 확인`, this.template.named(app), {
      title: `${what} 받기 확인`,
      markdown: `${app}의 관리자가 ${what} 메일을 보내도 될지 물어요. 받으려면 아래 단추를 눌러 받을 것을 골라 주세요.`,
      buttons: [{ label: '받을 것 고르기', url: `${this.site}/store?mail=prefs&token=${token}` }],
      notes: ['고르지 않으면 지금처럼 그대로예요. 이 메일 때문에 새로 받는 것은 없어요.'],
    });
  }

  /**
   * 새 글 소식: 글의 앞부분(요약) · 글 링크 · 해지 링크 (본문 · 원클릭 해지 머리글 RFC 8058).
   * 요약은 마크다운이 아니라 글자로 싣는다 (코어가 문법을 걷은 앞부분, 남은 기호가 서식으로 읽히지 않게)
   */
  post(
    address: string,
    token: string,
    app: string,
    title: string,
    link: string,
    excerpt = '',
  ): MailMessage {
    const summary = excerpt.trim();
    return this.message(
      address,
      `[${app}] ${title}`,
      this.template.named(app),
      {
        title,
        markdown: `${app}에 새 글이 올라왔어요.`,
        ...(summary ? { lead: summary } : {}),
        buttons: [{ label: '글 읽기', url: link }],
        legal: [
          NoticeMail.prefsLink(this.site, token),
          { text: '그만 받기', url: `${this.site}/store?mail=unsubscribe&token=${token}` },
        ],
      },
      this.unsubscribe(token),
    );
  }

  /**
   * 가입자 소식 메일 (2026-11-27): 대표가 쓰고 관리자가 승인한 제목 · 본문. 광고성 정보의 표시(정보통신망법 제50조):
   * 제목 앞 (광고), 보낸 곳, 수신 거부 링크(본문 · 원클릭 해지 머리글 RFC 8058)
   */
  news(address: string, token: string, subject: string, body: string): MailMessage {
    return this.message(
      address,
      `(광고) ${subject}`,
      this.template,
      NoticeMail.newsParts(this.site, token, body),
      this.unsubscribe(token),
    );
  }

  /**
   * 회원 한 사람 알림 메일 (2026-11-29, 앱 함수의 notify): 10분 안의 알림을 한 통으로. 머리 이름은 앱 이름,
   * 해지 링크(본문 · 원클릭 해지 머리글 RFC 8058)는 알림 메일 받기만 끈다
   */
  notify(
    address: string,
    token: string,
    app: string,
    notes: readonly { subject: string; body: string }[],
  ): MailMessage {
    const parts = NoticeMail.notifyParts(this.site, token, app, notes);
    return this.message(
      address,
      `[${app}] ${parts.title ?? '알림'}`,
      this.template.named(app),
      parts,
      this.unsubscribe(token, 'notify-off'),
    );
  }

  /**
   * 앱 소식 메일 (2026-12-01): 머리 이름은 보내는 이름(없으면 앱 이름), 원클릭 해지 머리글 RFC 8058.
   * 구독자 탭에서 관리자가 직접 보낸 메일도 이 모양. prefs: 받는 것 바꾸기 링크 (받는 사람 목록의 메일에는 없다)
   */
  app(
    address: string,
    token: string,
    sender: string,
    subject: string,
    body: string,
    prefs = true,
  ): MailMessage {
    return this.message(
      address,
      `[${sender}] ${subject}`,
      this.template.named(sender),
      NoticeMail.appParts(this.site, token, sender, body, prefs),
      this.unsubscribe(token),
    );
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
    headers: readonly (readonly [string, string])[] = [],
  ): MailMessage {
    return new MailMessage(
      this.from,
      to,
      subject,
      template.text(parts),
      headers,
      template.html(subject, parts),
    );
  }

  private unsubscribe(
    token: string,
    path: 'unsubscribe' | 'notify-off' = 'unsubscribe',
  ): readonly (readonly [string, string])[] {
    return [
      ['List-Unsubscribe', `<${this.site}/api/p/email/${path}/${token}>`],
      ['List-Unsubscribe-Post', 'List-Unsubscribe=One-Click'],
    ];
  }
}
