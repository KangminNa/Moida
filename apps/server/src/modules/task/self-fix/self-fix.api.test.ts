import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import {
  Database,
  ErrorMarkService,
  ErrorSighting,
  OutboxWorker,
  SystemActor,
} from '../../platform';
import { SelfFixService } from './self-fix.service';

// Moida 고치기 (2026-12-12): 고치기를 켠 저장소 프로젝트가 있으면 서버가 모인 오류를 Moda의 일(self_fix)로 맡긴다.
// 오류 회차마다 일 하나, 열린 고치기 일이 있으면 기다린다. 모을 실패의 종류는 SelfFixPolicy 시험에

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
const system = new SystemActor();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function selfFixTasks(
  space: string,
): Promise<{ id: string; request_id: string; payload: Json }[]> {
  return db.sql<{ id: string; request_id: string; payload: Json }[]>`
    SELECT id, request_id, payload FROM task.tasks
     WHERE space_id = ${space} AND kind = 'self_fix' ORDER BY created_at`;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
});
after(() => api.close());

describe('Moida 고치기 (projects.selfFix · self_fix 일)', () => {
  let projectId = '';
  let space = '';

  test('고치기는 저장소를 이은 저장소 프로젝트만, 공간에 하나', async () => {
    const plain = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: '고치기 일반',
      }),
      201,
    );
    const denied = await api.request('PATCH', `/api/projects/${plain.id}`, owner, {
      version: plain.version,
      selfFix: true,
    });
    assert.equal(denied.status, 422, denied.text);
    const made = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        name: 'Moida 고치기',
        repoId: randomUUID(),
        selfFix: true,
      }),
      201,
    );
    assert.equal(made.selfFix, true);
    projectId = made.id;
    const second = await api.request('POST', '/api/projects', owner, {
      requestId: randomUUID(),
      name: 'Moida 고치기 둘',
      repoId: randomUUID(),
      selfFix: true,
    });
    assert.equal(second.status, 409, second.text);
    const [row] = await db.sql<{ space_id: string }[]>`
      SELECT space_id FROM task.projects WHERE id = ${projectId}`;
    assert.ok(row);
    space = row.space_id;
  });

  test('열린 오류를 회차마다 일 하나로 맡기고, 열린 고치기 일이 있으면 기다린다', async () => {
    const marks = api.service(ErrorMarkService);
    const fixes = api.service(SelfFixService);
    // 앞 시험이 남긴 열린 오류는 관리자가 닫아 둔다 (이 시험의 둘만 남게)
    const { items } = ok(await api.get('/api/error-marks', owner));
    for (const m of items as Json[])
      if (m.status === 'open')
        ok(
          await api.request('POST', `/api/error-marks/${m.id}/settle`, owner, {
            state: 'ignored',
            note: '시험',
          }),
        );
    for (const tag of ['mfixaa', 'mfixbb'])
      await marks.note(
        system,
        ErrorSighting.fromText('event', 'test.probe', 'event_failed', `고치기 ${tag}`, space),
      );
    assert.equal(await fixes.offer(system, new Date()), 1);
    await drain();
    // 열린 고치기 일이 있으니 다음 오류는 기다린다
    assert.equal(await fixes.offer(system, new Date()), 0);
    const tasks = await selfFixTasks(space);
    assert.equal(tasks.length, 1);
    const [task] = tasks;
    assert.ok(task);
    assert.ok(task.request_id.startsWith('self-fix:'));
    assert.deepEqual([task.payload.projectId, typeof task.payload.markId], [projectId, 'string']);
  });
});
