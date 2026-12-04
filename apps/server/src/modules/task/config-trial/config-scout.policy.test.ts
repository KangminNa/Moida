import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ConnectorPresets } from '../external-tool/connector-preset.policy';
import { ConfigScout, type ScoutFacts } from './config-scout.policy';

// 설정 견주기 제안 살피기 (docs/운영.md 13.6 P7 마무리): 새로 보인 것만, 앞 주에 알린 것 · 열린 견주기 · 쓰는 값은 빼고

const facts = (over: Partial<ScoutFacts>): ScoutFacts => ({
  cli: [],
  agents: [],
  open: [],
  connectors: [],
  seen: [],
  ...over,
});
const agent = (tool: string, model: string) =>
  ({ id: `a-${model}`, name: `에이전트 ${model}`, tool, model, external_tools: [] }) as never;

describe('ConfigScout', () => {
  test('공간 · 주마다 request_id 하나', () => {
    const a = ConfigScout.requestId('s', new Date('2026-12-01T00:00:00Z'));
    assert.equal(a, ConfigScout.requestId('s', new Date('2026-12-03T00:00:00Z')));
    assert.notEqual(a, ConfigScout.requestId('s', new Date('2026-12-09T00:00:00Z')));
    assert.ok(a.startsWith(`${ConfigScout.PREFIX}s:`));
  });

  test('쓰지 않는 모델 · 더하지 않은 추천 커넥터 · 새 CLI 버전을 알리고 seen에 남긴다', () => {
    const s = ConfigScout.signals(
      facts({
        cli: [{ engine: 'claude', version: '2.2.0' }],
        agents: [agent('claude', 'opus')],
      }),
    );
    assert.deepEqual(s.cli, ['- claude: 2.2.0']);
    assert.ok(s.models.some((l) => l.includes('claude sonnet')));
    assert.ok(!s.models.some((l) => l.includes('claude opus')), '쓰는 모델은 빼기');
    assert.equal(s.presets.length, ConnectorPresets.ALL.length);
    assert.ok(s.seen.includes('cli:claude@2.2.0'));
    assert.equal(ConfigScout.empty(s), false);
  });

  test('앞 주에 알린 것 · 열린 견주기 · 더한 커넥터는 다시 알리지 않는다', () => {
    const first = ConfigScout.signals(facts({ agents: [agent('claude', 'opus')] }));
    const preset = ConnectorPresets.ALL[0];
    const again = ConfigScout.signals(
      facts({
        agents: [agent('claude', 'opus')],
        seen: first.seen,
        connectors: preset ? [{ name: preset.name, url: preset.url }] : [],
        open: [{ kind: 'model', agent_id: 'x', candidate: 'haiku' }],
      }),
    );
    assert.ok(ConfigScout.empty(again));
    assert.deepEqual(again.seen, first.seen);
    const fresh = ConfigScout.signals(
      facts({ open: [{ kind: 'model', agent_id: 'x', candidate: 'haiku' }] }),
    );
    assert.ok(!fresh.models.some((l) => l.includes('haiku')), '열린 견주기의 값은 빼기');
  });

  test('앞 주 payload의 seen만 읽는다', () => {
    assert.deepEqual(ConfigScout.seenOf({ scout: { seen: ['a', 1, 'b'] } }), ['a', 'b']);
    assert.deepEqual(ConfigScout.seenOf(null), []);
    assert.equal(ConfigScout.openLines([]), null);
  });
});
