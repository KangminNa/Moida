import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { AgentUser } from './agent-user';
import type { AppCodeBase } from './app-code-base';
import { AppQa } from './app-qa';
import { QaApp } from './qa-app';
import { QaFeatures } from './qa-features';
import { QaOutside } from './qa-outside';
import type { ShotBundle } from './shot-bundle';

// 지도 앱 QA (2026-11-29): 핀으로 고르기와 위치를 찾지 못한 장소. 진짜 moida.map과 같은 규칙으로 핀을 꽂는다:
// 좌표가 있으면 핀, 주소만 있으면 찾아서 핀(기능의 responses.map.missing에 적은 이름은 찾지 못함), 둘 다 없으면 없음

describe('앱 QA: 지도 핀 규칙', () => {
  test('좌표 · 주소 · map.missing으로 핀을 정하고, 부른 것을 지도로 남긴다', () => {
    const outside = new QaOutside(QaApp.of('{}'));
    outside.use({ map: { missing: ['찾지 못함'] } });
    const pins = outside.pins('create', [
      { name: '좌표', lat: 37.5, lng: 127 },
      { name: '주소', address: '서울 중구' },
      { name: '찾지 못함', address: '어딘가' },
      { name: '아무것도 없음' },
      { name: '빈 좌표', lat: '', lng: '' },
    ]);
    assert.deepEqual(pins, [0, 1]);
    assert.deepEqual(
      outside.stubs.map((s) => [s.kind, s.name]),
      [['map', 'create']],
    );
  });

  test('기능 목록의 responses.map.missing은 이름 목록이어야 한다', () => {
    const bad = QaFeatures.parse(
      JSON.stringify({
        features: [
          { id: 'a', name: 'a', steps: [{ expect: 'x' }], responses: { map: { missing: 'x' } } },
        ],
      }),
    );
    assert.ok(bad.problems.some((p) => p.includes('responses.map.missing')));
  });
});

describe('앱 QA: 지도 핀으로 고르기', {
  skip: AppQa.chromium() === null ? 'Chromium 없음' : false,
}, () => {
  test('핀을 누르면 고르기 알림이 오고, 위치를 찾지 못한 장소는 진짜와 같은 안내가 보인다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-pins-'));
    try {
      const qa = new AppQa(AgentUser.parse('self') as AgentUser, {
        workDir: dir,
        env: () => ({ PATH: process.env.PATH ?? '', HOME: dir }),
      });
      const places = [
        { name: '카페 하나', category: '카페', address: '서울 중구' },
        { name: '빵집 둘', category: '빵집', lat: 37.57, lng: 126.98 },
        { name: '주소 없는 곳', category: '카페' },
      ];
      const screen = `<!doctype html><html><body>
<moida-place-list src="places.json"></moida-place-list><p id="msg"></p>
<script src="_/moida.js"></script>
<script>
document.querySelector('moida-place-list').addEventListener('moida:select', (e) => {
  document.getElementById('msg').textContent = '골랐어요: ' + e.detail.place.name;
});
</script></body></html>`;
      const features = {
        features: [
          {
            id: 'pin',
            name: '핀으로 고르기',
            who: 'visitor',
            responses: { map: { missing: ['카페 하나'] } },
            steps: [
              { expect: '3곳' },
              { expect: '2곳은 위치를 찾지 못해 목록에만 있어요' },
              { click: "[aria-label='지도 핀: 빵집 둘']" },
              { expect: '골랐어요: 빵집 둘' },
            ],
          },
          {
            id: 'found',
            name: '거르면 핀도 줄어든다',
            who: 'visitor',
            steps: [
              { expect: '1곳은 위치를 찾지 못해 목록에만 있어요' },
              { click: '빵집' },
              { expect: '1곳' },
              { click: "[aria-label='지도 핀: 빵집 둘']" },
              { expect: '골랐어요: 빵집 둘' },
            ],
          },
        ],
      };
      const files = {
        'moida.json': JSON.stringify({ tables: { likes: { columns: { n: 'int' } } } }),
        'index.html': screen,
        'places.json': JSON.stringify(places),
        'qa/features.json': JSON.stringify(features),
      };
      const bundle = {
        files: new Map(Object.entries(files).map(([n, t]) => [n, Buffer.from(t)])),
        known: new Set<string>(),
      } as unknown as ShotBundle;
      await qa.check(
        { files: [] } as unknown as AppCodeBase,
        bundle,
        false,
        AbortSignal.timeout(120_000),
        () => {},
      );
      const report = qa.report as {
        features: { id: string; result: string; stubbed: string[] }[];
        afterDeploy: string[];
      };
      for (const f of report.features) assert.equal(f.result, 'passed', JSON.stringify(report));
      assert.deepEqual(report.features[0]?.stubbed, ['지도']);
      assert.ok(report.afterDeploy.some((t) => t.startsWith('지도')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
