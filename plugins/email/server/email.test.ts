import assert from 'node:assert/strict';
import { connect, createServer, type Server } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { DomainEvent, RuleViolation } from '../../../apps/server/src/plugin-api';
import { ChatSaidHandler } from './chat-said.handler';
import { CodeMailer } from './code-mailer';
import { FakeSmtp } from './fake-smtp';
import { MailMessage } from './mail-message';
import { MailTemplate } from './mail-template';
import { NoticeMail } from './notice-mail';
import { NoticeSentHandler } from './notice-sent.handler';
import { SmtpGateway } from './smtp.gateway';
import { MailGate, MailLimits } from './usage';

/** 한도 안: 늘 보내도 된다 (한도는 아래 사용량 테스트와 API 테스트가 본다) */
const open = new MailGate(async () => ({ ok: true }));

// 알림 메일 (2026-11-26): 메일 한 통의 모양 · SMTP 주고받기 · 알림 이벤트에서 메일로
const USER = 'me@gmail.example';
const PASSWORD = 'abcd efgh ijkl mnop';
let smtp: FakeSmtp;
const plain = (host: string, port: number) => connect({ host, port });
const gateway = (password = PASSWORD) =>
  new SmtpGateway('127.0.0.1', smtp.port, USER, password, () => plain('127.0.0.1', smtp.port));
const settings = (values: Record<string, string>) => ({ get: (k: string) => values[k] });
const mail = NoticeMail.of(
  settings({ user: USER, to: 'admin@mail.example', siteUrl: 'https://moida.example/' }),
) as NoticeMail;

/** DATA 원문에서 머리글 하나 (접힌 줄은 이어 붙인다) */
function header(data: string, name: string): string {
  const unfolded = data.replace(/\r\n /g, ' ');
  return (
    unfolded
      .split('\r\n')
      .find((l) => l.startsWith(`${name}: `))
      ?.slice(name.length + 2) ?? ''
  );
}
/** encoded-word를 풀어 원래 글로 */
function decode(value: string): string {
  return value
    .split(' ')
    .map((w) => Buffer.from(w.replace(/^=\?UTF-8\?B\?|\?=$/g, ''), 'base64').toString())
    .join('');
}
/** 본문 part 하나 (multipart면 그 종류의 part, 아니면 통째로) */
function part(data: string, type: 'plain' | 'html'): string {
  const cut = data.indexOf('\r\n\r\n');
  const head = data.slice(0, cut);
  const rest = data.slice(cut + 4);
  const boundary = /boundary="([^"]+)"/.exec(head)?.[1];
  const base64 = (v: string) => Buffer.from(v.replace(/\r\n/g, ''), 'base64').toString();
  if (!boundary) return type === 'plain' ? base64(rest) : '';
  const section = rest
    .split(`--${boundary}`)
    .find((p) => p.includes(`Content-Type: text/${type}; charset=UTF-8`));
  return section ? base64(section.slice(section.indexOf('\r\n\r\n') + 4)) : '';
}
function body(data: string): string {
  return part(data, 'plain');
}

before(async () => {
  smtp = await FakeSmtp.start(USER, PASSWORD);
});
after(() => smtp.close());

describe('MailMessage', () => {
  test('긴 한국어 제목은 75자 이하 encoded-word 여러 개로 접고, 풀면 그대로다', () => {
    const subject =
      '[Moida] 승인 요청: 매거진 3호 발행을 기다려요 · 표지와 목차를 확인해 주세요'.repeat(2);
    const data = new MailMessage(USER, 'admin@mail.example', subject, '본문').render(
      'Moida',
      new Date(0),
    );
    const raw = data.split('\r\n\r\n')[0] ?? '';
    for (const word of raw.match(/=\?UTF-8\?B\?[^?]*\?=/g) ?? [])
      assert.ok(word.length <= 75, word);
    assert.equal(decode(header(data, 'Subject')), subject);
    assert.match(header(data, 'From'), /<me@gmail\.example>$/);
  });

  test('줄바꿈으로 머리글을 끼워 넣지 못한다 (주소는 거절, 제목은 한 줄로)', () => {
    assert.throws(
      () => new MailMessage(USER, 'a@b.example\r\nBcc: x@y.example', '제목', '본문'),
      RuleViolation,
    );
    const data = new MailMessage(USER, 'a@b.example', '제목\r\nBcc: x@y.example', '본문').render(
      'Moida',
      new Date(0),
    );
    assert.equal(header(data, 'Bcc'), '');
    assert.equal(decode(header(data, 'Subject')), '제목 Bcc: x@y.example');
  });
});

describe('메일 모양 (템플릿 · HTML, 2026-11-29)', () => {
  const template = new MailTemplate('카페 지도', '#0a7d55', '모이다 · 서울');
  const styled = new NoticeMail(
    USER,
    'admin@mail.example',
    'https://moida.example',
    true,
    template,
  );

  test('HTML이 있으면 multipart/alternative: 글자 part와 HTML part, 경계는 메일마다 다르다', () => {
    const first = styled.test().render('Moida', new Date(0));
    const second = styled.test().render('Moida', new Date(0));
    const type = header(first, 'Content-Type');
    assert.match(type, /^multipart\/alternative; boundary="moida-[0-9a-f]{24}"$/);
    assert.notEqual(type, header(second, 'Content-Type'));
    assert.match(part(first, 'plain'), /이 메일이 보이면/);
    const html = part(first, 'html');
    assert.match(html, /^<!doctype html>/);
    assert.match(html, />카페 지도</, '머리 이름');
    assert.match(html, /#0a7d55/, '강조색');
    assert.match(html, /모이다 · 서울/, '바닥글');
    assert.doesNotMatch(html, /<script/i);
  });

  test('소식 메일: 마크다운은 서식으로, 광고 표시 · 보낸 곳 · 수신 거부는 두 part와 머리글에 늘 붙는다', () => {
    const data = styled
      .news('a@b.example', 'tok123', '이번 주', '## 새 카페\n\n**성수** 세 곳\n\n- 하나\n- 둘')
      .render('Moida', new Date(0));
    assert.equal(decode(header(data, 'Subject')), '(광고) 이번 주');
    assert.equal(
      header(data, 'List-Unsubscribe'),
      '<https://moida.example/api/p/email/unsubscribe/tok123>',
    );
    const html = part(data, 'html');
    assert.match(html, /<h2[^>]*>새 카페<\/h2>/);
    assert.match(html, /<strong>성수<\/strong> 세 곳/);
    assert.match(html, /<li[^>]*>하나<\/li><li[^>]*>둘<\/li>/);
    assert.match(html, /store\?mail=unsubscribe&amp;token=tok123/);
    assert.match(html, /보낸 곳: https:\/\/moida\.example/);
    const text = part(data, 'plain');
    assert.doesNotMatch(text, /\*\*|##/, '글자 part에는 마크다운 기호가 없다');
    assert.match(text, /• 하나/);
    assert.match(text, /수신 거부: https:\/\/moida\.example\/store\?mail=unsubscribe&token=tok123/);
  });

  test('본문 싣기를 꺼 두면 알림 본문은 HTML에도 없다', () => {
    const off = new NoticeMail(USER, USER, 'https://moida.example', false, template);
    const data = off.notice('제목', '비공개 내용', '/admin').render('Moida', new Date(0));
    assert.doesNotMatch(part(data, 'html'), /비공개 내용/);
    assert.doesNotMatch(part(data, 'plain'), /비공개 내용/);
  });

  test('인증코드는 크게, 머리 이름은 제목의 앱', () => {
    const mailer = new CodeMailer(gateway(), USER, open, template);
    const message = mailer.message(
      'who@mail.example',
      '[성수 지도] 가입 인증코드 123456',
      '성수 지도 가입 인증코드: 123456\n\n10분 안에 가입 화면에 넣어 주세요.',
    );
    const data = message.render('Moida', new Date(0));
    const html = part(data, 'html');
    assert.match(html, /font-size:32px[^>]*>123456</);
    assert.match(html, />성수 지도</);
    assert.match(html, /10분 안에/);
    assert.match(part(data, 'plain'), /123456/);
  });

  test('검색 구독 소식: 마크다운 본문 · 해지 링크 · 원클릭 해지 머리글', () => {
    const mailer = new CodeMailer(gateway(), USER, open, template);
    const data = mailer
      .letter({
        to: 'who@mail.example',
        subject: '성수 팝업 소식 (12월 5일)',
        markdown: '## 새로 나온 것\n\n- **성수** 팝업 하나',
        unsubscribeUrl: 'https://moida.example/search/unsubscribe?t=abc',
        oneClickUrl: 'https://moida.example/api/subscriptions/unsubscribe?t=abc',
      })
      .render('Moida', new Date(0));
    assert.equal(
      header(data, 'List-Unsubscribe'),
      '<https://moida.example/api/subscriptions/unsubscribe?t=abc>',
    );
    assert.equal(header(data, 'List-Unsubscribe-Post'), 'List-Unsubscribe=One-Click');
    assert.match(part(data, 'html'), /<strong>성수<\/strong> 팝업 하나/);
    assert.match(part(data, 'plain'), /search\/unsubscribe\?t=abc/);
  });

  test('설정의 템플릿: 틀린 색은 기본색, 빈 이름은 Moida, 바닥글은 줄을 살리되 5줄 · 빈 줄 없이', () => {
    const t = MailTemplate.of(
      settings({
        templateColor: 'red',
        templateName: '  ',
        templateFooter: 'a\r\n\r\nBcc: x\n3\n4\n5\n6',
      }),
    );
    assert.equal(t.color, MailTemplate.ACCENT);
    assert.equal(t.name, 'Moida');
    assert.equal(t.footer, 'a\nBcc: x\n3\n4\n5');
    assert.equal(MailTemplate.of(settings({ templateColor: '#AABBCC' })).color, '#aabbcc');
  });
});

describe('새 글 소식 · 여러 줄 바닥글 (2026-11-29)', () => {
  const template = new MailTemplate(
    '카페 지도',
    '#0a7d55',
    '모이다 · 서울\n문의 <hello@moida.example>',
  );
  const styled = new NoticeMail(USER, USER, 'https://moida.example', true, template);

  test('새 글 소식은 제목 아래 글의 앞부분을 글자 그대로(인용 모양) 싣고, 미리 보기 줄에도 쓴다', () => {
    const data = styled
      .post(
        'a@b.example',
        'tok9',
        '카페 지도',
        '성수 새 카페',
        'https://x.example/p',
        '1. <b>성수</b> **세** 곳',
      )
      .render('Moida', new Date(0));
    const html = part(data, 'html');
    assert.match(
      html,
      /border-left:3px solid #0a7d55[^>]*>1\. &lt;b&gt;성수&lt;\/b&gt; \*\*세\*\* 곳<\/p>/,
    );
    assert.doesNotMatch(html, /<b>성수/, '요약의 HTML은 글자로');
    assert.doesNotMatch(html, /<ol/, '요약은 마크다운으로 읽지 않는다');
    assert.match(html, /display:none[^>]*>1\. &lt;b&gt;성수/);
    assert.match(part(data, 'plain'), /1\. <b>성수<\/b> \*\*세\*\* 곳/);
    const bare = styled.post('a@b.example', 'tok9', '카페 지도', '제목', 'https://x.example/p');
    assert.doesNotMatch(part(bare.render('Moida', new Date(0)), 'html'), /border-left:3px/);
  });

  test('바닥글의 줄은 HTML에서 <br>, 글자 part에서는 줄이고 이스케이프는 그대로', () => {
    const data = styled.test().render('Moida', new Date(0));
    assert.match(part(data, 'html'), /모이다 · 서울<br>문의 &lt;hello@moida\.example&gt;/);
    assert.match(part(data, 'plain'), /모이다 · 서울\r?\n문의 <hello@moida\.example>/);
  });
});

describe('회원 한 사람 알림 메일 (2026-11-29)', () => {
  const token = 'n'.repeat(43);

  test('SMTP로 간 실제 MIME: 앱 이름 머리 · 묶인 알림 · 해지 링크 · 원클릭 해지 머리글 (회원 알림만 끄는 길)', async () => {
    await gateway().send(
      mail.notify('member@mail.example', token, '카페 지도', [
        { subject: '예약 확인', body: '**성수점** 3시 예약이 잡혔어요' },
        { subject: '자리 알림', body: '- 창가 자리\n- 2명' },
      ]),
      '카페 지도',
      new Date(0),
    );
    const sent = smtp.mails.at(-1);
    assert.ok(sent);
    assert.equal(sent.to, 'member@mail.example');
    assert.equal(decode(header(sent.data, 'Subject')), '[카페 지도] 카페 지도 알림 2개');
    assert.equal(
      header(sent.data, 'List-Unsubscribe'),
      `<https://moida.example/api/p/email/notify-off/${token}>`,
    );
    assert.equal(header(sent.data, 'List-Unsubscribe-Post'), 'List-Unsubscribe=One-Click');
    const html = part(sent.data, 'html');
    assert.match(html, />카페 지도</, '머리 이름은 앱 이름');
    assert.match(html, /<strong>성수점<\/strong> 3시 예약이 잡혔어요/);
    assert.match(html, /예약 확인/);
    assert.match(html, /store\?mail=notify-off&amp;token=n{43}/);
    const text = part(sent.data, 'plain');
    assert.match(text, /카페 지도의 알림 메일 받기를 켜서 보내는 메일이에요/);
    assert.match(
      text,
      /알림 메일 그만 받기: https:\/\/moida\.example\/store\?mail=notify-off&token=n{43}/,
    );
    assert.doesNotMatch(text, /\(광고\)/, '알림은 광고가 아니다 (광고는 소식 메일로)');
  });

  test('알림이 하나면 그 제목이 메일 제목이다', () => {
    const data = mail
      .notify('member@mail.example', token, '카페 지도', [
        { subject: '예약 확인', body: '3시예요' },
      ])
      .render('카페 지도', new Date(0));
    assert.equal(decode(header(data, 'Subject')), '[카페 지도] 예약 확인');
  });
});

describe('SmtpGateway', () => {
  test('SMTP 서버 칸은 주소째 넣어도 호스트 이름만 쓴다 (https:// · 경로 · 포트를 떼고, 비면 Gmail)', () => {
    for (const raw of [
      'mail.example.com',
      ' https://mail.example.com ',
      'https://Mail.Example.com/',
      'smtps://mail.example.com:465',
      'mail.example.com:465/x?y',
    ])
      assert.equal(SmtpGateway.hostOf(raw), 'mail.example.com', raw);
    assert.equal(SmtpGateway.hostOf(''), 'smtp.gmail.com');
    assert.equal(SmtpGateway.hostOf('https://'), 'smtp.gmail.com');
  });

  test('로그인하고 한 통 보낸다: 받는 주소 · 제목 · 본문의 콘솔 링크', async () => {
    await gateway().send(
      mail.notice('승인 요청: 글 공개', '비공개 내용', '/admin/approvals'),
      'Moida',
      new Date(),
    );
    const sent = smtp.mails.at(-1);
    assert.ok(sent);
    assert.equal(sent.from, USER);
    assert.equal(sent.to, 'admin@mail.example');
    assert.equal(decode(header(sent.data, 'Subject')), '[Moida] 승인 요청: 글 공개');
    const text = body(sent.data);
    assert.match(text, /https:\/\/moida\.example\/admin\/approvals/);
    assert.doesNotMatch(text, /비공개 내용/, '본문 싣기를 켜지 않으면 제목 · 링크만');
    assert.deepEqual(smtp.commands.slice(-6), [
      'EHLO moida',
      'AUTH',
      `MAIL FROM:<${USER}>`,
      'RCPT TO:<admin@mail.example>',
      'DATA',
      'QUIT',
    ]);
  });

  test('로그인 거절(535)은 앱 비밀번호를 알려 주고, 비밀번호를 오류 글에 싣지 않는다', async () => {
    const before = smtp.mails.length;
    await assert.rejects(
      gateway('wrong-password').send(mail.test(), 'Moida', new Date()),
      (e: Error) => {
        assert.match(e.message, /앱 비밀번호/);
        assert.doesNotMatch(e.message, /wrong-password/);
        return true;
      },
    );
    assert.equal(smtp.mails.length, before);
  });

  test('받는 사람을 거절하면 메일 서버의 번호와 글로 실패한다', async () => {
    const blocked = new NoticeMail(USER, 'nobody@blocked.example', 'https://moida.example', false);
    await assert.rejects(gateway().send(blocked.test(), 'Moida', new Date()), /550/);
  });

  test('메일 서버가 끊거나 답하지 않으면 어느 단계인지와 흔한 까닭을 알린다 (2026-11-28)', async () => {
    // 인사 · EHLO까지 답하고 로그인(AUTH)에서 끊는 서버, 붙기만 하고 아무 말도 하지 않는 서버
    const cut = createServer((s) => {
      s.write('220 hi\r\n');
      s.on('data', (d) => (String(d).startsWith('EHLO') ? s.write('250 ok\r\n') : s.destroy()));
    });
    const mute = createServer(() => undefined);
    const listen = (server: Server) =>
      new Promise<number>((done) =>
        server.listen(0, '127.0.0.1', () => done((server.address() as { port: number }).port)),
      );
    const [cutPort, mutePort] = [await listen(cut), await listen(mute)];
    class Quick extends SmtpGateway {
      protected override readonly timeoutMs = 300;
    }
    const via = (port: number) =>
      new Quick('127.0.0.1', port, USER, PASSWORD, () => plain('127.0.0.1', port));
    try {
      await assert.rejects(
        via(cutPort).send(mail.test(), 'Moida', new Date()),
        /로그인 단계에서 연결을 끊었어요.*앱 비밀번호/,
      );
      await assert.rejects(
        via(mutePort).send(mail.test(), 'Moida', new Date()),
        (e: Error) => /붙지 못했어요|0\.3초/.test(e.message) && !e.message.includes(PASSWORD),
      );
    } finally {
      cut.close();
      mute.close();
    }
  });
});

describe('NoticeMail · NoticeSentHandler', () => {
  test('설정이 틀리면 보내지 않는다 (주소 모양 · 바깥 주소)', () => {
    assert.equal(NoticeMail.of(settings({ user: 'not-mail', siteUrl: 'https://a.example' })), null);
    assert.equal(NoticeMail.of(settings({ user: USER, siteUrl: 'ftp://a.example' })), null);
    assert.equal(NoticeMail.of(settings({ user: USER, siteUrl: 'https://a.example' }))?.to, USER);
  });

  test('바깥 주소를 비우면 이 Moida의 웹 주소, 다른 호스트면 경고 (2026-11-29)', () => {
    const web = 'https://blog.example';
    assert.equal(NoticeMail.of(settings({ user: USER }), web)?.site, web);
    assert.equal(NoticeMail.of(settings({ user: USER })), null, '둘 다 없으면 보내지 않는다');
    assert.equal(
      NoticeMail.siteOf(settings({ siteUrl: 'https://apps.example/' }), web),
      'https://apps.example',
    );
    const origins = new (class {
      readonly web = web;
      readonly apps = 'https://apps.example';
      owns(url: string) {
        return [this.web, this.apps].includes(new URL(url).origin);
      }
    })();
    assert.equal(NoticeMail.isForeign(web, origins), false);
    assert.equal(NoticeMail.isForeign('https://apps.example', origins), false);
    assert.equal(NoticeMail.isForeign('http://mail.example', origins), true);
    assert.equal(NoticeMail.isForeign('', origins), false);
  });

  test('링크는 이 Moida 안의 경로만, 본문은 켰을 때만', () => {
    const outside = body(mail.notice('제목', '', '//evil.example/x').render('Moida', new Date()));
    assert.match(outside, /https:\/\/moida\.example\/admin\r\n/);
    const detailed = new NoticeMail(USER, USER, 'https://moida.example', true);
    assert.match(
      body(detailed.notice('제목', '자세한 글', '/admin').render('Moida', new Date())),
      /자세한 글/,
    );
  });

  test('알림 이벤트 하나에 메일 한 통, 다른 이벤트 · 설정 없음은 건너뛴다', async () => {
    const before = smtp.mails.length;
    const event = (name: string) =>
      new DomainEvent(name, 1, '00000000-0000-7000-8000-000000000001', {
        title: '작업 실패',
        body: '',
        link: '/admin/tasks',
        tag: 'x',
      });
    await new NoticeSentHandler(gateway(), mail, open).handle(event(NoticeSentHandler.TOPIC));
    await new NoticeSentHandler(gateway(), mail, open).handle(event('platform.plugin.changed'));
    await new NoticeSentHandler(null, null, open).handle(event(NoticeSentHandler.TOPIC));
    assert.equal(smtp.mails.length, before + 1);
    assert.equal(decode(header(smtp.mails.at(-1)?.data ?? '', 'Subject')), '[Moida] 작업 실패');
  });

  test('자동화 결과 (2026-11-27): 메일로 받는 회차의 답 · 실패만 한 통, 답은 늘 싣고 대화 · HTML 링크', async () => {
    const before = smtp.mails.length;
    const chatId = '00000000-0000-7000-8000-0000000000c1';
    const said = (data: Record<string, unknown>) =>
      new DomainEvent(ChatSaidHandler.TOPIC, 1, '00000000-0000-7000-8000-000000000002', {
        chatId,
        title: '아침 요약',
        kind: 'final',
        taskId: 't1',
        text: '어제 소식 다섯 줄',
        ...data,
      });
    const handler = new ChatSaidHandler(gateway(), mail, open);
    await handler.handle(said({ mail: true }));
    const sent = smtp.mails.at(-1)?.data ?? '';
    assert.equal(decode(header(sent, 'Subject')), '[Moida] 아침 요약');
    assert.match(body(sent), /어제 소식 다섯 줄/);
    assert.match(body(sent), new RegExp(`https://moida\\.example/admin/chats/${chatId}/report`));
    await handler.handle(said({ mail: true, kind: 'failed', text: '시간 초과' }));
    assert.equal(
      decode(header(smtp.mails.at(-1)?.data ?? '', 'Subject')),
      '[Moida] 못 했어요 · 아침 요약',
    );
    // 메일로 받지 않는 대화 · 덧붙인 말의 답 · 설정 없음은 보내지 않는다
    await handler.handle(said({}));
    await handler.handle(said({ mail: true, kind: 'reply' }));
    await new ChatSaidHandler(null, null, open).handle(said({ mail: true }));
    assert.equal(smtp.mails.length, before + 2);
  });

  test('메일 한도에 닿으면 알림 메일을 보내지 않는다 (2026-11-27)', async () => {
    const before = smtp.mails.length;
    const asked: unknown[] = [];
    const shut = new MailGate(async (_op, input) => {
      asked.push(input);
      return { ok: false };
    });
    await new NoticeSentHandler(gateway(), mail, shut).handle(
      new DomainEvent(NoticeSentHandler.TOPIC, 1, '00000000-0000-7000-8000-000000000003', {
        title: '작업 실패',
      }),
    );
    assert.equal(smtp.mails.length, before);
    assert.deepEqual(asked, [{ kind: 'notice' }]);
  });
});

describe('메일 사용량 한도 (MailLimits, 2026-11-27)', () => {
  test('한 통씩 가는 메일은 하루 상한까지, 여러 명에게 가는 메일은 80%까지', () => {
    const limits = new MailLimits(100, 0);
    assert.equal(limits.room('code', 99, 99), 1);
    assert.equal(limits.room('code', 100, 100), 0);
    assert.equal(limits.room('post', 79, 79), 1);
    assert.equal(limits.room('post', 80, 80), 0, '남은 20%는 인증코드 · 알림 몫');
  });

  test('한 달 상한이 있으면 둘 중 작은 쪽, 0이면 한 달 상한 없음', () => {
    const limits = new MailLimits(100, 1000);
    assert.equal(limits.room('code', 10, 995), 5);
    assert.equal(limits.room('news', 10, 800), 0);
    assert.equal(new MailLimits(100, 0).room('code', 10, 99999), 90);
  });

  test('회원 알림은 여러 명에게 가는 메일처럼 상한의 80%까지만 (인증코드 몫을 남긴다)', () => {
    const limits = new MailLimits(100, 0);
    assert.equal(limits.room('notify', 79, 79), 1);
    assert.equal(limits.room('notify', 80, 80), 0);
  });

  test('설정 칸의 글: 비었거나 틀리면 기본값, 음수는 0', () => {
    assert.equal(MailLimits.count(undefined, 300), 300);
    assert.equal(MailLimits.count('abc', 300), 300);
    assert.equal(MailLimits.count('500', 300), 500);
    assert.equal(MailLimits.count('-3', 300), 0);
  });
});
