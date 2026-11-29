import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { AgentUser } from './agent-user';
import type { AppCodeBase } from './app-code-base';
import { AppQa } from './app-qa';
import { QaApp } from './qa-app';
import { QaFeatures } from './qa-features';
import { QaFiles } from './qa-files';
import { QaStatic } from './qa-static';
import { QaRefused, QaStore, QaWho } from './qa-store';
import type { ShotBundle } from './shot-bundle';

// 앱 QA (2026-11-29, docs/스토어.md 16장): 기능 목록 · 바뀐 파일 · 데이터 길 · 규칙 · 실제로 눌러 보기
const MANIFEST = JSON.stringify({
  members: true,
  tables: {
    reviews: { columns: { body: 'text' }, read: 'anyone', write: 'owner' },
    notes: { columns: { body: 'text' }, read: 'member', write: 'member' },
    points: { columns: { amount: 'int' }, read: 'owner', write: 'admin' },
  },
  functions: { spend: { call: 'member', as: 'app' } },
});
const SCREEN = `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body>
<ul id="list"></ul><input id="body"><button id="send">리뷰 쓰기</button><button id="edit">첫 리뷰 고치기</button>
<button id="pay">포인트 쓰기</button><p id="msg"></p>
<script src="_/moida.js"></script>
<script>
const msg = document.getElementById('msg');
async function load() {
  const { rows } = await moida.from('reviews').select();
  document.getElementById('list').replaceChildren(...rows.map((r) => Object.assign(document.createElement('li'), { textContent: r.body })));
}
document.getElementById('send').onclick = async () => {
  try { await moida.from('reviews').insert({ body: document.getElementById('body').value }); await load(); } catch (e) { msg.textContent = '거절: ' + e.message; }
};
document.getElementById('edit').onclick = async () => {
  try { const { rows } = await moida.from('reviews').select(); await moida.from('reviews').update(rows[0].id, { body: '고침' }); await load(); msg.textContent = '고쳤어요'; } catch (e) { msg.textContent = '거절: ' + e.message; }
};
document.getElementById('pay').onclick = async () => {
  try { const out = await moida.fn('spend', { amount: 10 }); msg.textContent = '남은 포인트 ' + out.left; } catch (e) { msg.textContent = '실패: ' + e.message; }
};
load();
</script></body></html>`;
const SPEND = `import { moida } from 'moida';
export default async (input) => {
  await moida.from('points').insert({ amount: -input.amount });
  return { left: 90 };
};`;
const FEATURES = {
  features: [
    {
      id: 'write-review',
      name: '리뷰 쓰기',
      who: 'member',
      path: '',
      steps: [
        { fill: '#body', value: '좋은 곳' },
        { click: '#send' },
        { expect: '좋은 곳' },
        { expectRow: { table: 'reviews', op: 'insert', via: 'direct' } },
      ],
    },
    {
      id: 'others-review',
      name: '남의 리뷰 고치기',
      who: 'member',
      path: '',
      steps: [
        { fill: '#body', value: 'A의 리뷰' },
        { click: '#send' },
        { as: 'B' },
        { click: '#edit' },
        { expectDenied: true },
        { expect: '거절' },
      ],
    },
    {
      id: 'spend',
      name: '포인트 차감',
      who: 'member',
      path: '',
      steps: [
        { click: '#pay' },
        { expectRow: { table: 'points', op: 'insert', via: 'fn:spend' } },
        { expect: '남은 포인트' },
      ],
    },
  ],
};

const bundleOf = (files: Record<string, string>): ShotBundle =>
  ({
    files: new Map(Object.entries(files).map(([n, t]) => [n, Buffer.from(t)])),
    known: new Set<string>(),
  }) as unknown as ShotBundle;
const baseOf = (files: { name: string; text: string | null }[]): AppCodeBase =>
  ({ files }) as unknown as AppCodeBase;

describe('앱 QA: 기능 목록 · 바뀐 파일 · 데이터 길', () => {
  test('기능 목록을 읽고, 틀린 순서 · 겹친 id를 짚고, 일부러 지우는 파일(removed)을 받는다', () => {
    const ok = QaFeatures.parse(JSON.stringify({ ...FEATURES, removed: ['old.png'] }));
    assert.deepEqual(ok.problems, []);
    assert.deepEqual(ok.removed, ['old.png']);
    assert.equal(ok.features[2]?.rows[0]?.label, 'spend 함수 (points 쓰기)');
    assert.equal(ok.features[1]?.denied, true);
    const bad = QaFeatures.parse(
      JSON.stringify({
        features: [
          { id: 'x', name: 'a', steps: [{ jump: 1 }] },
          { id: 'x', name: 'b', steps: [{ click: 'a' }] },
        ],
      }),
    );
    assert.equal(bad.problems.length, 2);
    assert.match(QaFeatures.parse(null).problems[0] ?? '', /qa\/features\.json이 없어요/);
    assert.deepEqual(
      QaFeatures.parse(null, false).problems,
      [],
      '표 · 함수가 없는 앱은 기능 목록이 없어도 된다',
    );
  });

  test('바뀐 파일: app.zip에 빠진 파일은 사라진다고 떨어뜨리고, removed에 적었거나 받지 못한 파일은 괜찮다', () => {
    const base = [
      { name: 'index.html', text: '<p>a</p>' },
      { name: 'icon-32.png', text: 'png' },
      { name: 'icon-180.png', text: 'png' },
      { name: 'big.jpg', text: null },
    ];
    const now = new Map([
      ['index.html', Buffer.from('<p>b</p>')],
      ['about.html', Buffer.from('<p>c</p>')],
    ]);
    const packed = QaFiles.of(base, now, new Set(), true, ['icon-180.png']);
    assert.deepEqual(packed.removed, ['icon-180.png', 'icon-32.png']);
    assert.deepEqual(packed.unexpected, ['icon-32.png']);
    assert.equal(packed.summary, '추가 1 · 바뀜 1 · 삭제 2');
    assert.match(packed.problem ?? '', /사라지는 파일: icon-32\.png/);
    const overlay = QaFiles.of(base, now, new Set(), false, []);
    assert.deepEqual(
      [overlay.removed, overlay.problem],
      [[], null],
      '바꾼 파일만 낸 일은 앞 버전 위에 얹는다',
    );
  });

  test('데이터 길: 관리자 전용 표에 화면이 바로 쓰면 오류, 모르는 표 · 함수도 오류, 쓰지 않는 표는 경고', () => {
    const app = QaApp.of(MANIFEST);
    const { features } = QaFeatures.parse(JSON.stringify(FEATURES));
    const files = new Map([
      ['index.html', Buffer.from(SCREEN)],
      ['functions/spend.ts', Buffer.from(SPEND)],
    ]);
    const clean = QaStatic.check(app, features, files);
    assert.deepEqual(
      clean.filter((f) => f.level === 'error'),
      [],
    );
    assert.ok(clean.some((f) => f.text.includes('쓰지 않는 표: notes')));
    const direct = new Map([
      ['app.js', Buffer.from("moida.from('points').insert({ amount: 1 }); moida.fn('ghost');")],
    ]);
    const texts = QaStatic.check(app, features, direct)
      .filter((f) => f.level === 'error')
      .map((f) => f.text);
    assert.ok(
      texts.some((t) => t.includes('관리자 전용 표 points')),
      texts.join(' | '),
    );
    assert.ok(texts.some((t) => t.includes('선언하지 않은 함수 ghost')));
  });

  test('규칙: member 표는 넣기만, owner 표는 내 줄만, admin 표는 회원이 못 쓰고 앱 권한만, 길은 기록된다', () => {
    const store = new QaStore(QaApp.of(MANIFEST));
    const a = new QaWho(QaStore.A);
    const b = new QaWho(QaStore.B);
    const note = store.insert('notes', { body: 'n' }, a, 'direct') as { id: string };
    assert.throws(() => store.update('notes', note.id, { body: 'x' }, a, 'direct'), QaRefused);
    const review = store.insert('reviews', { body: 'r' }, a, 'direct') as { id: string };
    store.update('reviews', review.id, { body: 'r2' }, a, 'direct');
    assert.throws(
      () => store.update('reviews', review.id, { body: 'x' }, b, 'direct'),
      /내가 쓴 줄만/,
    );
    assert.throws(() => store.insert('points', { amount: 1 }, a, 'direct'), /관리자만/);
    assert.throws(
      () => store.insert('reviews', { body: 'v' }, new QaWho(null), 'direct'),
      /로그인/,
    );
    store.insert('points', { amount: -10 }, new QaWho(null, true), 'fn:spend');
    assert.equal(
      store.list('points', a, { filters: [], order: null, limit: 10, offset: 0 }).rows.length,
      0,
      'owner 표: 앱이 넣은 줄은 회원 것이 아니다',
    );
    assert.equal(
      store.list('reviews', new QaWho(null), { filters: [], order: null, limit: 10, offset: 0 })
        .rows.length,
      1,
    );
    assert.throws(() => store.insert('reviews', { nope: 1 }, a, 'direct'), /없는 칸/);
    const last = store.writes.find((w) => w.table === 'points' && w.ok);
    assert.equal(last?.via, 'fn:spend');
  });
});

// 실제로 눌러 보기: 칸의 Chromium이 있어야 한다 (없으면 건너뛴다). 함수는 Deno가 있으면 (MOIDA_QA_DENO)
const chromium = AppQa.chromium();
describe('앱 QA: 기능마다 눌러 보기', { skip: chromium === null ? 'Chromium 없음' : false }, () => {
  const room = (dir: string) => ({
    workDir: dir,
    env: () => ({ PATH: process.env.PATH ?? '', HOME: dir }),
  });
  const agent = AgentUser.parse('self') as AgentUser;
  const files = {
    'moida.json': MANIFEST,
    'index.html': SCREEN,
    'functions/spend.ts': SPEND,
    'qa/features.json': JSON.stringify(FEATURES),
  };

  test('통과 · 기대대로 거절 · 함수 길(Deno가 없으면 미검증)이 결과에 남는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-run-'));
    try {
      const qa = new AppQa(agent, room(dir));
      const check = await qa.check(
        baseOf([]),
        bundleOf(files),
        false,
        AbortSignal.timeout(120_000),
        () => {},
      );
      const report = qa.report as {
        features: { id: string; result: string; data: string }[];
        status: string;
      };
      const result = Object.fromEntries(report.features.map((f) => [f.id, f.result]));
      assert.equal(result['write-review'], 'passed', JSON.stringify(report));
      assert.equal(result['others-review'], 'denied_ok', JSON.stringify(report));
      const deno =
        AppQa.deno() !== null && existsSync(join(__dirname, '../../functions/runtime/sdk.js'));
      assert.equal(result.spend, deno ? 'passed' : 'untested', JSON.stringify(report));
      assert.equal(check.ok, true, check.tail);
      assert.equal(report.status, deno ? 'passed' : 'partial');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('기대한 글자가 안 보이면 그 기능이 떨어지고 까닭 · 그림 경로가 AI에게 간다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-fail-'));
    try {
      const broken = {
        features: [
          {
            id: 'missing',
            name: '없는 글자',
            who: 'visitor',
            path: '',
            steps: [{ expect: '없는 글자 12345' }],
          },
        ],
      };
      const qa = new AppQa(agent, room(dir));
      const check = await qa.check(
        baseOf([]),
        bundleOf({ ...files, 'qa/features.json': JSON.stringify(broken) }),
        false,
        AbortSignal.timeout(120_000),
        () => {},
      );
      assert.equal(check.ok, false);
      assert.match(check.tail, /기능 missing \(없는 글자\)/);
      assert.match(check.tail, /\.moida\/qa\/qa-missing\.png/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
