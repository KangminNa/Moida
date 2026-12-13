import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ConnectorPresets } from './connector-preset.policy';
import { ExternalTool } from './external-tool';

describe('ConnectorPresets (C2)', () => {
  test('키 · 이름이 겹치지 않고, 모두 커넥터 만들기의 규칙(이름 · 주소 · 로그인 방식 · 머리글)을 지난다', () => {
    const keys = ConnectorPresets.ALL.map((p) => p.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(new Set(ConnectorPresets.ALL.map((p) => p.name)).size, keys.length);
    for (const preset of ConnectorPresets.ALL) {
      const tool = ExternalTool.open('s', preset.name, ConnectorPresets.fields(preset), new Date());
      assert.equal(tool.name, preset.name);
      assert.match(preset.url, /^https:\/\//, preset.key);
      assert.ok(preset.does.length > 0, preset.key);
    }
  });

  test('Google 캘린더는 요청 권한을 일정 쓰기 · 읽기로 좁히고, 주소가 바뀌면 비운다 (2026-12-13)', () => {
    const preset = ConnectorPresets.find('google-calendar');
    const tool = ExternalTool.open('s', preset.name, ConnectorPresets.fields(preset), new Date());
    const row = tool.unsaved as { oauth_scope: string | null };
    assert.equal(
      row.oauth_scope,
      'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly',
    );
    tool.edit({ url: 'https://other.example.com/mcp' }, new Date());
    assert.equal((tool.unsaved as { oauth_scope: string | null }).oauth_scope, null);
  });

  test('추천 MCP가 있는 서비스의 API 주소는 propose_api로 받지 않는다 (2026-12-13)', () => {
    for (const base of [
      'https://www.googleapis.com/calendar/v3',
      'https://api.github.com',
      'https://acme.atlassian.net/rest/api/3',
      'https://app.asana.com/api/1.0',
    ])
      assert.throws(() => ConnectorPresets.assertNoPresetFor(base), /추천 MCP/, base);
    for (const base of [
      'https://www.googleapis.com/drive/v3',
      'https://api.example.com/v1',
      'https://evilatlassian.net/api',
      'https://app.asana.com/apix',
    ])
      assert.doesNotThrow(() => ConnectorPresets.assertNoPresetFor(base), base);
    for (const preset of ConnectorPresets.ALL)
      for (const prefix of preset.apis ?? [])
        assert.match(prefix, /^https:\/\/(\*\.)?[a-z0-9.-]+(\/[^/]+)*$/, preset.key);
  });

  test('목록에 없는 키는 404', () => {
    assert.throws(() => ConnectorPresets.find('nothing'), /추천 목록에 없는/);
  });
});
