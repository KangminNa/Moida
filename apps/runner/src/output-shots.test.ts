import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { AgentUser } from './agent-user';
import type { JobWorkspace } from './job-workspace';
import { OutputShots } from './output-shots';
import type { RunEvent } from './progress';
import { ResultShots } from './result-shots';
import { ShotBrowser } from './shot-browser';
import { ShotReport } from './shot-report';

// 칸이 없는 일(대표 · general)의 화면 결과물 (2026-11-29): 올리기 전에 찍어 보고, 찍을 수 없는 자리면 떨어뜨린다.
// Chromium이 없는 컴퓨터에서는 찍는 테스트를 건너뛴다

const self = AgentUser.parse('self') as AgentUser;
const PAGE =
  '<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width"><title>독서 모임</title></head>' +
  '<body><main><h1>독서 모임</h1><p>이번 주 읽을 책</p></main></body></html>';

/** 칸이 없는 일의 작업 자리 (work/outputs) */
async function place(files: Readonly<Record<string, string>>) {
  const root = await mkdtemp(join(tmpdir(), 'moida-output-shots-'));
  const workDir = join(root, 'work');
  const outputsDir = join(workDir, 'outputs');
  await mkdir(outputsDir, { recursive: true });
  await mkdir(join(root, 'home'));
  for (const [name, body] of Object.entries(files)) await writeFile(join(outputsDir, name), body);
  const workspace = { workDir, outputsDir, homeDir: join(root, 'home') } as unknown as JobWorkspace;
  return { root, outputsDir, workspace };
}

async function run(shots: OutputShots) {
  const notes: string[] = [];
  const checks = await shots.check(new AbortController().signal, (e: RunEvent) =>
    notes.push(String(e.body)),
  );
  return { checks, notes };
}

describe('칸이 없는 일의 화면 결과물 (OutputShots)', () => {
  test('outputs에 HTML이 없으면 검사하지 않는다', async () => {
    const { root, workspace } = await place({ '정리.md': '# 정리' });
    const { checks } = await run(new OutputShots(workspace, null));
    assert.deepEqual(checks, []);
    await rm(root, { recursive: true, force: true });
  });

  test('찍을 수 없는 자리(AI 사용자가 없는 운영 러너)면 "결과 화면"을 떨어뜨리고 만들기 일로 맡기라고 한다', async () => {
    const { root, workspace } = await place({ '시안.html': PAGE });
    const { checks, notes } = await run(new OutputShots(workspace, null));
    assert.deepEqual(
      checks.map((c) => [c.name, c.ok, c.how]),
      [[OutputShots.NAME, false, '찍지 못함']],
    );
    assert.match(
      checks[0]?.tail ?? '',
      /delegate_task로 디자이너 · 개발자 역할에 만들기\(make\)로 맡겨요/,
    );
    assert.ok(notes.includes('이 자리에서는 결과 화면을 찍을 수 없어요'), notes.join(' | '));
    await rm(root, { recursive: true, force: true });
  });

  test('Chromium이 없으면 찍지 않고 기록에만 적는다 (일을 실패로 끝내지 않는다)', async () => {
    const before = process.env.MOIDA_SHOT_CHROMIUM;
    process.env.MOIDA_SHOT_CHROMIUM = 'off';
    try {
      const { root, workspace } = await place({ 'index.html': PAGE });
      const { checks, notes } = await run(new OutputShots(workspace, self));
      assert.deepEqual(checks, []);
      assert.ok(
        notes.some((n) => /Chromium이 없어/.test(n)),
        notes.join(' | '),
      );
      await rm(root, { recursive: true, force: true });
    } finally {
      if (before === undefined) delete process.env.MOIDA_SHOT_CHROMIUM;
      else process.env.MOIDA_SHOT_CHROMIUM = before;
    }
  });

  test('찍을 수 있으면 데스크톱 · 폰을 찍어 기계 검사(참고 비교는 빼고)하고, 그림은 결과물 폴더 밖에 둔다', {
    skip: ShotBrowser.chromium() === null,
  }, async () => {
    const { root, outputsDir, workspace } = await place({ '시안.html': PAGE });
    const { checks } = await run(new OutputShots(workspace, self));
    assert.deepEqual(
      checks.map((c) => [c.name, c.ok]),
      [
        [OutputShots.NAME, true],
        [ShotReport.A11Y, true],
      ],
    );
    // 결과물 폴더에는 AI가 낸 파일만: 찍은 그림은 JobRun이 결과 화면으로 따로 올린다 (OutputUploader.shipShots)
    assert.deepEqual(await readdir(outputsDir), ['시안.html']);
    const shots = await readdir(join(workspace.workDir, ResultShots.DIR));
    for (const name of Object.keys(ResultShots.CARD)) assert.ok(shots.includes(name), name);
    // 다시 검사해도 찍은 그림은 화면으로 보지 않는다
    const again = await run(new OutputShots(workspace, self));
    assert.equal(again.checks.length, 2);
    await rm(root, { recursive: true, force: true });
  });

  test('빈 화면 · 스크립트 오류는 떨어뜨려 그림 경로와 함께 AI에게 다시 보인다', {
    skip: ShotBrowser.chromium() === null,
  }, async () => {
    const broken =
      '<!doctype html><html><body><script>throw new Error("깨짐")</script></body></html>';
    const { root, workspace } = await place({ 'index.html': broken });
    const { checks } = await run(new OutputShots(workspace, self));
    assert.equal(checks[0]?.ok, false);
    assert.match(checks[0]?.tail ?? '', /\.moida\/shots\/desktop\.png/);
    assert.match(checks[0]?.tail ?? '', /깨짐/);
    await rm(root, { recursive: true, force: true });
  });
});
