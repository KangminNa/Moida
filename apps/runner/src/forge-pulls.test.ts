import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ForgePulls, PullRefused } from './forge-pulls';
import { FakeForgeApi } from './testing/fake-forge-api';

// 러너가 여는 PR (테스트용 Forgejo REST로).

const TOKEN = 'forgejo_unit_0123456789';
let forge: FakeForgeApi;

before(async () => {
  forge = await FakeForgeApi.start(TOKEN);
});
after(() => forge.close());

describe('ForgePulls', () => {
  test('없으면 PR을 열고, 같은 브랜치의 열린 PR이 있으면 본문만 고친다 (다른 브랜치의 PR은 그대로)', async () => {
    const pulls = ForgePulls.of(forge.url, TOKEN, 'https://forge.example/me/app.git');
    await pulls.ensure('moida/other', 'main', '다른 일', '본문');
    const first = await pulls.ensure('moida/a', 'main', '제목', '본문 1');
    const again = await pulls.ensure('moida/a', 'main', '제목', '본문 2');
    assert.equal(again.number, first.number);
    assert.match(first.url, /\/me\/app\/pulls\/2$/);
    assert.deepEqual(
      forge.open.map((p) => [p.head, p.base]),
      [
        ['moida/other', 'main'],
        ['moida/a', 'main'],
      ],
    );
    assert.deepEqual(
      forge.calls.slice(2).map((c) => `${c.method} ${c.path}`),
      [
        'GET /repos/me/app/pulls',
        'POST /repos/me/app/pulls',
        'GET /repos/me/app/pulls',
        'PATCH /repos/me/app/pulls/2',
      ],
    );
    assert.ok(forge.calls.every((c) => c.authorization === `token ${TOKEN}`));
  });

  test('토큰이 틀리면 PullRefused, 저장소 주소가 아니면 PullRefused', async () => {
    const wrong = ForgePulls.of(forge.url, 'nope', 'https://forge.example/me/app');
    await assert.rejects(wrong.ensure('moida/b', 'main', 't', 'b'), PullRefused);
    assert.throws(() => ForgePulls.of(forge.url, TOKEN, 'https://forge.example/only'), PullRefused);
  });
});
