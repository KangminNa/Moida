import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { JobProjectTools } from './job-project-tools';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 프로젝트 도구 (2026-12-10 B): 칸 일이면 파일을 tools/<이름>/에 풀고, 지시문에 목록을 그린다
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));
const TOOL = { name: 'scrape', description: '가격 모으기', run: 'node main.mjs', revision: 2 };

test('칸 일: 파일을 풀고 ../tools 안내를 그린다', async () => {
  const tools = JobProjectTools.from(
    Json.of({ project_tools: [{ ...TOOL, files: { 'main.mjs': 'ok', 'lib/a.mjs': 'a' } }] }),
  );
  assert.ok(tools);
  assert.equal(tools.unpacks, true);
  const part = tools.part(PACK);
  assert.match(part, /# 프로젝트 도구/);
  assert.match(part, /- scrape: 가격 모으기 — 실행: `node main.mjs`/);
  assert.match(part, /\.\.\/tools\/<이름>\//);
  const dir = await mkdtemp(join(tmpdir(), 'moida-tools-'));
  try {
    await tools.unpack(dir);
    assert.equal(await readFile(join(dir, 'scrape', 'lib', 'a.mjs'), 'utf8'), 'a');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Moda: 파일 없이 목록만, 맡기라고 그린다. 빈 목록이면 단락이 없다', () => {
  const tools = JobProjectTools.from(Json.of({ project_tools: [{ ...TOOL, files: null }] }));
  assert.ok(tools);
  assert.equal(tools.unpacks, false);
  assert.match(tools.part(PACK), /delegate_task/);
  assert.equal(JobProjectTools.from(Json.of({ project_tools: [] })), null);
  assert.equal(JobProjectTools.from(Json.of({})), null);
});

test('자리 밖을 가리키는 경로 · 틀린 이름의 도구는 버린다', () => {
  for (const bad of [
    { ...TOOL, files: { '../x': 'x' } },
    { ...TOOL, files: { '/etc/x': 'x' } },
    { ...TOOL, files: { 'a/./b': 'x' } },
    { ...TOOL, name: '../up', files: {} },
  ])
    assert.equal(
      JobProjectTools.from(Json.of({ project_tools: [bad] })),
      null,
      JSON.stringify(bad),
    );
});
