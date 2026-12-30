import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CODEX_SESSIONS } from './cli-sessions';
import { Json } from './json';
import { LineagePlace } from './lineage-store';
import { ToolRefused } from './mcp-client';
import type { MoidaServer, SessionChunk } from './moida-server';
import { Redactor, RunLog } from './redactor';
import { SessionUpload } from './session-upload';

// Moda 세션 넣기 (S1c): 세션 키 자리의 CLI 세션 파일(본 세션 + 하위 에이전트)을 바이트 자리로 이어 넣는다.
// 넣은 끝은 pushed.json에, 서버가 받은 끝이 다르면(session_gap) 그 자리부터, 실패는 일을 막지 않는다

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'moida-upload-'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** 받은 끝을 파일 키마다 기억하는 가짜 서버 (조각이 그 끝에서 시작하지 않으면 session_gap) */
function fakeServer(start: Record<string, number> = {}) {
  const ends = new Map(Object.entries(start));
  const sent: SessionChunk[] = [];
  const server = {
    async pushSession(chunk: SessionChunk): Promise<number> {
      sent.push(chunk);
      const end = ends.get(chunk.fileKey) ?? 0;
      if (chunk.fromByte !== end)
        throw new ToolRefused('conflict', '틈', Json.of({ reason: 'session_gap', expected: end }));
      ends.set(chunk.fileKey, end + chunk.data.length);
      return end + chunk.data.length;
    },
  } as unknown as MoidaServer;
  return { server, sent, ends };
}

const log = new RunLog(new Redactor([]));

function placeWith(name: string): LineagePlace {
  const place = new LineagePlace(join(dir, name));
  mkdirSync(join(place.root, 'config', 'projects', '-work', 'sess-1', 'subagents'), {
    recursive: true,
  });
  return place;
}

describe('SessionUpload', () => {
  test('본 세션과 하위 에이전트 파일을 조각으로, 다음 실행은 이어서', async () => {
    const place = placeWith('p1');
    const main = join(place.root, 'config', 'projects', '-work', 'sess-1.jsonl');
    writeFileSync(main, 'a'.repeat(SessionUpload.CHUNK + 10));
    writeFileSync(
      join(place.root, 'config', 'projects', '-work', 'sess-1', 'subagents', 'agent-x.jsonl'),
      'sub\n',
    );
    writeFileSync(join(place.root, 'config', 'projects', '-work', 'other.jsonl'), 'x\n');
    const { server, sent, ends } = fakeServer();
    await new SessionUpload(server, log).push(place, 'sess-1', 'task-1');
    assert.deepEqual(
      sent.map((c) => [c.fileKey, c.fromByte, c.data.length, c.taskId]),
      [
        ['p1/config/projects/-work/sess-1.jsonl', 0, SessionUpload.CHUNK, 'task-1'],
        ['p1/config/projects/-work/sess-1.jsonl', SessionUpload.CHUNK, 10, 'task-1'],
        ['p1/config/projects/-work/sess-1/subagents/agent-x.jsonl', 0, 4, 'task-1'],
      ],
    );
    assert.equal(
      await place.pushedTo('p1/config/projects/-work/sess-1.jsonl'),
      SessionUpload.CHUNK + 10,
    );

    appendFileSync(main, 'bb');
    sent.length = 0;
    await new SessionUpload(server, log).push(place, 'sess-1', 'task-2');
    assert.deepEqual(
      sent.map((c) => [c.fromByte, c.data.toString(), c.taskId]),
      [[SessionUpload.CHUNK + 10, 'bb', 'task-2']],
    );
    assert.equal(ends.get('p1/config/projects/-work/sess-1.jsonl'), SessionUpload.CHUNK + 12);
  });

  test('Codex의 세션 파일은 codex로 넣고 다음 실행은 이어서', async () => {
    const place = new LineagePlace(join(dir, 'cx'), CODEX_SESSIONS);
    const day = join('config', 'sessions', '2026', '12', '30');
    mkdirSync(join(place.root, day), { recursive: true });
    const path = join(day, 'rollout-2026-12-30T01-02-03-01a2-b3.jsonl');
    writeFileSync(join(place.root, path), 'a\n');
    writeFileSync(join(place.root, day, 'rollout-2026-12-30T01-02-03-other.jsonl'), 'x\n');
    const { server, sent } = fakeServer();
    await new SessionUpload(server, log).push(place, '01a2-b3', 'task-1');
    appendFileSync(join(place.root, path), 'b\n');
    await new SessionUpload(server, log).push(place, '01a2-b3', 'task-2');
    assert.deepEqual(
      sent.map((c) => [c.tool, c.fileKey, c.fromByte, c.data.toString(), c.taskId]),
      [
        ['codex', `cx/${path}`, 0, 'a\n', 'task-1'],
        ['codex', `cx/${path}`, 2, 'b\n', 'task-2'],
      ],
    );
  });

  test('pushed.json을 잃으면 서버가 받은 끝부터', async () => {
    const place = placeWith('p2');
    writeFileSync(join(place.root, 'config', 'projects', '-work', 'sess-1.jsonl'), '0123456789');
    const { server, sent } = fakeServer({ 'p2/config/projects/-work/sess-1.jsonl': 6 });
    await new SessionUpload(server, log).push(place, 'sess-1', 'task-1');
    assert.deepEqual(
      sent.map((c) => [c.fromByte, c.data.toString()]),
      [
        [0, '0123456789'],
        [6, '6789'],
      ],
    );
    assert.equal(await place.pushedTo('p2/config/projects/-work/sess-1.jsonl'), 10);
  });

  test('서버가 거절해도 던지지 않는다', async () => {
    const place = placeWith('p3');
    writeFileSync(join(place.root, 'config', 'projects', '-work', 'sess-1.jsonl'), 'x\n');
    const server = {
      async pushSession(): Promise<number> {
        throw new ToolRefused('rule_violation', '세션을 남기지 않는 일이에요');
      },
    } as unknown as MoidaServer;
    await new SessionUpload(server, log).push(place, 'sess-1', 'task-1');
    assert.equal(await place.pushedTo('p3/config/projects/-work/sess-1.jsonl'), 0);
  });

  test('세션 id 모양이 아니면 아무것도', async () => {
    const place = placeWith('p4');
    assert.deepEqual(await place.sessionFiles('../x'), []);
  });
});
