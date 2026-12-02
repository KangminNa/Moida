import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Actor } from '../base/actor';
import { NotFound } from '../base/errors';
import { PackageCapability } from '../plugin/package-capability';
import { PluginCapabilities } from '../plugin/plugin-capabilities';
import { BaseCapability, type CapabilityEffect, type CapabilityTarget } from './capability';
import { CapabilityGate } from './capability-gate.policy';
import { CapabilityRegistry } from './capability-registry';

// 능력의 문과 등록부 (Moida 2 S1, docs/운영.md 8.1): DB 없이 도는 단위 시험

class Direct extends BaseCapability<object> {
  readonly scope = 'write';
  readonly inputSchema = { properties: {} };
  constructor(
    readonly name: string,
    readonly effects: readonly CapabilityEffect[],
  ) {
    super();
  }
  input(): object {
    return {};
  }
  override async run(): Promise<object> {
    return { ok: true };
  }
}

class Approved extends BaseCapability<object> {
  readonly scope = 'write';
  readonly inputSchema = { properties: {} };
  readonly effects: readonly CapabilityEffect[] = ['publish'];
  constructor(readonly name: string) {
    super();
  }
  input(): object {
    return {};
  }
  override async target(_actor: Actor): Promise<CapabilityTarget> {
    return { kind: 'thing', id: 'x', version: 1 };
  }
  override async runApproved(): Promise<void> {}
}

describe('능력의 문 (CapabilityGate)', () => {
  test('가장 무거운 효과가 문을 정한다', () => {
    assert.equal(CapabilityGate.of(['read']), 'now');
    assert.equal(CapabilityGate.of(['read', 'write']), 'now');
    assert.equal(CapabilityGate.of(['write', 'tune']), 'notify');
    for (const outward of ['publish', 'deploy', 'send', 'delete', 'outbound'] as const)
      assert.equal(CapabilityGate.of(['write', outward]), 'approval', outward);
    assert.equal(CapabilityGate.of(['publish', 'grant']), 'owner');
    assert.equal(CapabilityGate.of(['grant']), 'owner');
  });

  test('효과가 없거나 모르는 효과면 등록하지 못한다', () => {
    assert.throws(() => CapabilityGate.of([]), /비었어요/);
    assert.throws(() => CapabilityGate.of(['fly' as CapabilityEffect]), /모르는 효과/);
  });

  test('승인 · 읽기만', () => {
    assert.equal(CapabilityGate.approves(['send']), true);
    assert.equal(CapabilityGate.approves(['grant']), true);
    assert.equal(CapabilityGate.approves(['tune']), false);
    assert.equal(CapabilityGate.readOnly(['read']), true);
    assert.equal(CapabilityGate.readOnly(['read', 'write']), false);
  });
});

describe('능력 등록부 (CapabilityRegistry)', () => {
  test('등록하고 이름으로 찾는다. MCP 도구 이름은 점을 밑줄로', () => {
    const registry = new CapabilityRegistry();
    const cap = new Approved('blog.post.publish');
    registry.register(cap);
    registry.register(new Direct('app_data.rows.read', ['read']));
    assert.equal(registry.get('blog.post.publish'), cap);
    assert.equal(cap.toolName, 'blog_post_publish');
    assert.deepEqual(
      registry.all().map((c) => c.name),
      ['blog.post.publish', 'app_data.rows.read'],
    );
    assert.equal(registry.has('blog.post.delete'), false);
    assert.throws(() => registry.get('blog.post.delete'), NotFound);
  });

  test('같은 이름 · 이름의 모양이 아닌 것은 받지 않는다', () => {
    const registry = new CapabilityRegistry();
    registry.register(new Approved('blog.post.publish'));
    assert.throws(() => registry.register(new Approved('blog.post.publish')), /이미 등록/);
    for (const name of ['publish', 'Blog.post', 'blog..post', 'a.b.c.d.e', 'blog.post-publish'])
      assert.throws(() => registry.register(new Approved(name)), /모양이 아니에요/, name);
  });

  test('선언이 문과 맞아야 한다: 승인을 거치면 대상 · 승인 뒤 실행, 바로 하면 실행', () => {
    const registry = new CapabilityRegistry();
    assert.throws(
      () => registry.register(new Direct('mail.list.send', ['send'])),
      /runApproved/,
      '바깥으로 나가는 능력을 바로 하는 능력처럼 선언해도 승인을 피하지 못한다',
    );
    const hidden = new Approved('blog.app.publish');
    Object.defineProperty(hidden, 'exposed', { value: false });
    Object.defineProperty(hidden, 'target', { value: undefined });
    registry.register(hidden);
    assert.deepEqual(
      registry.exposed().map((c) => c.name),
      [],
      '서버만 올리는 능력은 도구가 없고 대상 읽기도 없어도 된다',
    );
    const noTarget = new Approved('blog.issue.publish');
    Object.defineProperty(noTarget, 'target', { value: undefined });
    assert.throws(() => registry.register(noTarget), /target이 있어야/);
    const noRun = new Approved('app.notes.read');
    Object.defineProperty(noRun, 'effects', { value: ['read'] });
    assert.throws(() => registry.register(noRun), /run이 있어야/);
  });
});

describe('기능 패키지의 능력 (플러그인 API 0.24)', () => {
  const texts = { send_id: '초안의 id', request_id: '요청 id', note: '남길 말' };

  test('목록 파일의 capabilities: 승인을 거치는 효과만, 글이 모두 있어야 한다', () => {
    const problems: string[] = [];
    const found = PluginCapabilities.of(
      {
        'email.app.send': {
          effects: ['send'],
          target: 'email_send',
          id: 'send_id',
          description: '보내기 승인',
          input: texts,
        },
        'email.read.list': {
          effects: ['read'],
          target: 'email_send',
          id: 'send_id',
          description: '읽기',
          input: texts,
        },
        'email.bad.text': {
          effects: ['send'],
          target: 'email_send',
          id: 'send_id',
          description: '',
          input: {},
        },
      },
      problems,
    );
    assert.equal(found.size, 3);
    assert.equal(problems.length, 2, problems.join('\n'));
    assert.match(problems[0] ?? '', /승인을 거치는 효과만/);
    assert.match(problems[1] ?? '', /description과 input/);
  });

  test('부르면 대상은 목록 파일의 종류 · 입력의 id · 버전 1, 실행은 패키지가 한다', async () => {
    const problems: string[] = [];
    const spec = PluginCapabilities.of(
      {
        'email.app.send': {
          effects: ['send'],
          target: 'email_send',
          id: 'send_id',
          description: '보내기 승인',
          input: texts,
        },
      },
      problems,
    ).get('email.app.send');
    assert.ok(spec);
    const cap = new PackageCapability('email.app.send', spec);
    assert.equal(cap.toolName, 'email_app_send');
    assert.equal(CapabilityGate.approves(cap.effects), true);
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const input = cap.input({ send_id: id });
    assert.deepEqual(await cap.target?.({} as Actor, input), {
      kind: 'email_send',
      id,
      version: 1,
    });
    assert.throws(() => cap.input({ send_id: '아님' }));
    assert.deepEqual(Object.keys(cap.text.input ?? {}).sort(), ['note', 'request_id', 'send_id']);
  });
});
