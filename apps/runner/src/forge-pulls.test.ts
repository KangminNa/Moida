import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ForgePulls, PullRefused } from './forge-pulls';
import { FakeGithubApi } from './testing/fake-github-api';

// 러너가 여는 PR (가짜 GitHub REST로).

const TOKEN = 'github_pat_unit_0123456789';
let github: FakeGithubApi;

before(async () => {
  github = await FakeGithubApi.start(TOKEN);
});
after(() => github.close());

describe('ForgePulls', () => {
  test('없으면 draft PR을 열고, 같은 브랜치의 열린 PR이 있으면 본문만 고친다 (PR은 하나)', async () => {
    const pulls = ForgePulls.of(github.url, TOKEN, 'https://github.com/me/app.git');
    const first = await pulls.ensure('moida/a', 'main', '제목', '본문 1');
    const again = await pulls.ensure('moida/a', 'main', '제목', '본문 2');
    assert.equal(again.number, first.number);
    assert.match(first.url, /\/me\/app\/pull\/1$/);
    assert.deepEqual(
      github.open.map((p) => [p.head, p.base, p.draft]),
      [['moida/a', 'main', true]],
    );
    assert.deepEqual(
      github.calls.map((c) => `${c.method} ${c.path}`),
      [
        'GET /repos/me/app/pulls',
        'POST /repos/me/app/pulls',
        'GET /repos/me/app/pulls',
        'PATCH /repos/me/app/pulls/1',
      ],
    );
  });

  test('토큰이 틀리면 PullRefused, 저장소 주소가 아니면 PullRefused', async () => {
    const wrong = ForgePulls.of(github.url, 'nope', 'https://github.com/me/app');
    await assert.rejects(wrong.ensure('moida/b', 'main', 't', 'b'), PullRefused);
    assert.throws(() => ForgePulls.of(github.url, TOKEN, 'https://github.com/only'), PullRefused);
  });

  test('Forgejo: 토큰 머리글 · draft 없이 열고, 열린 PR은 브랜치로 찾아 본문만 고친다 (Moida 2 S2)', async () => {
    const forgejo = await FakeGithubApi.start(TOKEN, 'forgejo');
    try {
      const pulls = ForgePulls.of(forgejo.url, TOKEN, 'https://forge.example/me/app', 'forgejo');
      await pulls.ensure('moida/other', 'main', '다른 일', '본문');
      const first = await pulls.ensure('moida/f', 'main', '제목', '본문 1');
      const again = await pulls.ensure('moida/f', 'main', '제목', '본문 2');
      assert.equal(again.number, first.number);
      assert.deepEqual(
        forgejo.open.map((p) => [p.head, p.draft]),
        [
          ['moida/other', false],
          ['moida/f', false],
        ],
      );
      assert.ok(forgejo.calls.every((c) => c.authorization === `token ${TOKEN}`));
    } finally {
      forgejo.close();
    }
  });
});
