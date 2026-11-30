import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { BrowserSlot } from './browser-slot';
import { BrowserStop, BrowserStopProblem } from './browser-stop';

// AI가 멈춘 자리(browser-stop.json)는 믿지 않는 입력이다: 모양 · 링크 · 크기를 본다.
// 브라우저 자리(BrowserSlot): 사이트 일과 결재된 클릭이 차례대로 하나씩.

describe('멈춘 자리 (browser-stop.json)', () => {
  test('사람이 넣을 칸(human, 개인정보 규칙 ①): 칸 이름 5개까지, 틀린 모양은 받지 않는다', () => {
    const base = {
      stop: 'final_click',
      page_url: 'https://shop.example/pay',
      button: { role: 'button', name: '결제' },
    };
    const click = BrowserStop.of({ ...base, human: [' 카드 번호 ', '인증 번호', '카드 번호'] });
    assert.deepEqual(click.human, ['카드 번호', '인증 번호']);
    assert.deepEqual(BrowserStop.of(base).human, []);
    assert.throws(() => BrowserStop.of({ ...base, human: '카드 번호' }), BrowserStopProblem);
    assert.throws(
      () => BrowserStop.of({ ...base, human: ['1', '2', '3', '4', '5', '6'] }),
      BrowserStopProblem,
    );
    assert.throws(() => BrowserStop.of({ ...base, human: [''] }), BrowserStopProblem);
  });

  test('final_click은 역할 · 이름 · 순번, login은 주소만', () => {
    const click = BrowserStop.of({
      stop: 'final_click',
      page_url: 'https://blog.example/write',
      button: { role: 'Button', name: ' 게시 ' },
      note: '제목과 본문을 채웠어요',
    });
    assert.deepEqual(
      [
        click.kind,
        click.pageUrl,
        click.button?.role,
        click.button?.name,
        click.button?.nth,
        click.note,
      ],
      ['final_click', 'https://blog.example/write', 'button', '게시', 0, '제목과 본문을 채웠어요'],
    );
    const login = BrowserStop.of({ stop: 'login', page_url: 'https://accounts.example/login' });
    assert.deepEqual([login.kind, login.button, login.reason], ['login', null, null]);
  });

  test('login의 까닭은 한 줄 · 괄호 없이 · 30자까지', () => {
    const of = (reason: unknown) =>
      BrowserStop.of({ stop: 'login', page_url: 'https://a.example/x', reason }).reason;
    assert.equal(of('캡차'), '캡차');
    assert.equal(of('  본인 인증\n(문자)  '), '본인 인증 문자');
    assert.equal(of('가'.repeat(50))?.length, 30);
    assert.equal(of('   '), null);
    assert.equal(of(3), null);
    // final_click에는 까닭이 없다
    const click = BrowserStop.of({
      stop: 'final_click',
      page_url: 'https://a.example/x',
      button: { role: 'button', name: '게시' },
      reason: '캡차',
    });
    assert.equal(click.reason, null);
  });

  test('틀린 모양은 붙잡지 않는다', () => {
    for (const raw of [
      { stop: 'publish', page_url: 'https://a.example' },
      {
        stop: 'final_click',
        page_url: 'javascript:alert(1)',
        button: { role: 'button', name: 'x' },
      },
      { stop: 'final_click', page_url: 'https://a.example', button: { role: 'button' } },
      { stop: 'final_click', page_url: 'https://a.example', button: { role: 'a b', name: 'x' } },
      {
        stop: 'final_click',
        page_url: 'https://a.example',
        button: { role: 'button', name: 'x', nth: -1 },
      },
      null,
    ])
      assert.throws(() => BrowserStop.of(raw), BrowserStopProblem, JSON.stringify(raw));
  });

  test('click_plan은 한 줄로 다듬은 요약과 1~50의 횟수 (F2)', () => {
    const plan = BrowserStop.of({
      stop: 'click_plan',
      page_url: 'https://map.example/list',
      plan: { summary: "  '대구 여행' 목록에\n12곳 저장 ", count: 12 },
    });
    assert.deepEqual(
      [plan.kind, plan.pageUrl, plan.button, plan.plan],
      [
        'click_plan',
        'https://map.example/list',
        null,
        { summary: "'대구 여행' 목록에 12곳 저장", count: 12 },
      ],
    );
    for (const bad of [
      { summary: '', count: 3 },
      { summary: '저장', count: 0 },
      { summary: '저장', count: 51 },
      { summary: '저장', count: 2.5 },
      { count: 3 },
      null,
    ])
      assert.throws(
        () => BrowserStop.of({ stop: 'click_plan', page_url: 'https://a.example', plan: bad }),
        BrowserStopProblem,
        JSON.stringify(bad),
      );
  });

  test('help(같이 하기)는 까닭 한 줄이 꼭, 물음은 있으면 · 제어 글자 · 줄바꿈은 빈칸으로, 길이를 자른다 (2026-11-30)', () => {
    const help = BrowserStop.of({
      stop: 'help',
      page_url: 'https://blog.example/write',
      reason: ' 발행 버튼이\n 안 보여요 ',
      ask: '카테고리를\u0007 골라 주세요',
    });
    assert.deepEqual(
      [help.kind, help.button, help.help],
      ['help', null, { reason: '발행 버튼이 안 보여요', ask: '카테고리를 골라 주세요' }],
    );
    const plain = BrowserStop.of({
      stop: 'help',
      page_url: 'https://blog.example/',
      reason: '막힘',
    });
    assert.deepEqual(plain.help, { reason: '막힘', ask: null });
    const long = BrowserStop.of({
      stop: 'help',
      page_url: 'https://a.example/',
      reason: 'ㄱ'.repeat(500),
    });
    assert.equal(long.help?.reason.length, 200);
    for (const bad of [{}, { reason: '' }, { reason: '   ' }, { reason: 3 }])
      assert.throws(
        () => BrowserStop.of({ stop: 'help', page_url: 'https://a.example/', ...bad }),
        BrowserStopProblem,
        JSON.stringify(bad),
      );
  });

  test('origins는 http(s)://호스트 모양 1~10개, 소문자 · 끝의 / 없이 겹치지 않게 (2026-11-29)', () => {
    const stop = BrowserStop.of({
      stop: 'origins',
      page_url: 'https://www.instagram.com/explore/tags/cafe/',
      origins: ['https://STATIC.cdninstagram.com/', 'https://static.cdninstagram.com'],
      note: '해시태그 화면이 비었어요',
    });
    assert.deepEqual(
      [stop.kind, stop.button, stop.origins, stop.note],
      ['origins', null, ['https://static.cdninstagram.com'], '해시태그 화면이 비었어요'],
    );
    for (const bad of [
      [],
      ['https://a.example/path'],
      ['*.cdninstagram.com'],
      ['ftp://a.example'],
      Array.from({ length: 11 }, (_, i) => `https://h${i}.example`),
      'https://a.example',
    ])
      assert.throws(
        () => BrowserStop.of({ stop: 'origins', page_url: 'https://a.example', origins: bad }),
        BrowserStopProblem,
        JSON.stringify(bad),
      );
  });

  test('button · field의 frame은 iframe 이름 · 경로 1~200자, 없으면 null (2026-11-30)', () => {
    const of = (frame: unknown) =>
      BrowserStop.of({
        stop: 'final_click',
        page_url: 'https://blog.example.com/write',
        button: { role: 'button', name: '발행', frame },
      }).button?.frame;
    assert.equal(of(' mainFrame '), 'mainFrame');
    assert.equal(of(undefined), null);
    for (const bad of ['  ', 'x'.repeat(201)])
      assert.throws(() => of(bad), /button\.frame/, JSON.stringify(bad));
  });

  test('upload는 파일 칸(역할 · 이름 · 순번)과 결과물 id 1~10개 (2026-11-30)', () => {
    const id = '0190f2a1-1111-7000-8000-000000000001';
    const ok = BrowserStop.of({
      stop: 'upload',
      page_url: 'https://blog.example.com/write',
      field: { role: 'button', name: '사진' },
      files: [id, id.toUpperCase()],
      note: '그림 5장',
    });
    assert.equal(ok.kind, 'upload');
    assert.deepEqual([ok.button?.role, ok.button?.name, ok.button?.nth], ['button', '사진', 0]);
    assert.deepEqual(ok.files, [id], '같은 것은 한 번');
    const ids = Array.from({ length: 11 }, (_, i) => id.replace(/1$/, String(i % 10)));
    for (const files of [[], ['img1.png'], ids, undefined])
      assert.throws(
        () =>
          BrowserStop.of({
            stop: 'upload',
            page_url: 'https://blog.example.com/write',
            field: { role: 'button', name: '사진' },
            files,
          }),
        BrowserStopProblem,
        JSON.stringify(files),
      );
    assert.throws(
      () => BrowserStop.of({ stop: 'upload', page_url: 'https://a.example', files: [id] }),
      /field\.role/,
    );
  });

  test('없으면 null, JSON이 아니거나 링크면 문제', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'moida-stop-'));
    try {
      assert.equal(await BrowserStop.read(join(dir, BrowserStop.FILE)), null);
      writeFileSync(join(dir, 'bad.json'), '{');
      await assert.rejects(BrowserStop.read(join(dir, 'bad.json')), BrowserStopProblem);
      writeFileSync(
        join(dir, 'real.json'),
        JSON.stringify({ stop: 'login', page_url: 'https://a.example' }),
      );
      symlinkSync(join(dir, 'real.json'), join(dir, BrowserStop.FILE));
      await assert.rejects(BrowserStop.read(join(dir, BrowserStop.FILE)), BrowserStopProblem);
      assert.equal((await BrowserStop.read(join(dir, 'real.json')))?.kind, 'login');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('브라우저 자리', () => {
  test('하나씩 차례대로: 앞이 놓아야 뒤가 잡는다', async () => {
    const slot = new BrowserSlot();
    const stop = new AbortController().signal;
    const order: string[] = [];
    const first = await slot.take(stop);
    const second = slot.take(stop).then((free) => {
      order.push('둘째');
      return free;
    });
    await new Promise((done) => setTimeout(done, 20));
    assert.deepEqual(order, [], '앞이 쥔 동안은 기다린다');
    first?.();
    first?.();
    (await second)?.();
    assert.deepEqual(order, ['둘째']);
    assert.ok(await slot.take(stop), '다 놓으면 바로 잡는다');
  });

  test('기다리다 멈추면 null이고, 줄은 이어진다', async () => {
    const slot = new BrowserSlot();
    const held = await slot.take(new AbortController().signal);
    const cut = new AbortController();
    const waiting = slot.take(cut.signal);
    cut.abort();
    assert.equal(await waiting, null);
    const third = slot.take(new AbortController().signal);
    held?.();
    assert.ok(await third, '멈춘 쪽을 건너 다음이 잡는다');
  });
});
