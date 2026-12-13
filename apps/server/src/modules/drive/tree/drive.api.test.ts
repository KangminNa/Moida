import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, DomainEvent, OutboxWorker } from '../../platform';
import { RoomMirrorHandler } from './room-mirror.handler';

// 파일 D1의 폴더 (2026-12-11). 보는 사람별: 방문자 · write 기기는 모두 403, 관리자만 본다 · 쓴다.
// 규칙: 같은 폴더의 같은 이름 409 name_taken(대소문자 무시), 깊이 8단계, 자기 안으로 옮기기 422 cycle,
// 휴지통 폴더 안은 없는 것처럼 404, 되살리기, 프로젝트 폴더는 프로젝트마다 하나

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Record<string, string>;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const mark = randomUUID().slice(0, 8);

async function folder(name: string, more: Json = {}): Promise<Json> {
  return ok(
    await api.request('POST', '/api/drive/folders', owner, {
      requestId: randomUUID(),
      name,
      ...more,
    }),
    201,
  );
}

const list = async (query = '') => ok(await api.get(`/api/drive${query}`, owner));

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'drive-writer')}` };
});

after(() => api.close());

describe('파일 D1 폴더 (api/drive)', () => {
  test('방문자 · write 기기는 403', async () => {
    assert.equal((await api.get('/api/drive', TestUser.visitor)).status, 403);
    assert.equal((await api.get('/api/drive/folders', TestUser.visitor)).status, 403);
    assert.equal(
      (
        await api.request('POST', '/api/drive/folders', TestUser.visitor, {
          requestId: randomUUID(),
          name: '방문자',
        })
      ).status,
      403,
    );
    const asWriter = await fetch(`${api.baseUrl}/api/drive/folders`, {
      method: 'POST',
      headers: { ...writer, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: randomUUID(), name: '기기' }),
    });
    assert.equal(asWriter.status, 403);
    const readWriter = await fetch(`${api.baseUrl}/api/drive`, { headers: writer });
    assert.equal(readWriter.status, 403);
  });

  test('만들기 · 같은 requestId는 처음 것 · 같은 이름은 409 name_taken', async () => {
    const requestId = randomUUID();
    const body = { requestId, name: `기획 ${mark}` };
    const first = ok(await api.request('POST', '/api/drive/folders', owner, body), 201);
    const again = ok(await api.request('POST', '/api/drive/folders', owner, body), 201);
    assert.equal(again.id, first.id);
    const reused = await api.request('POST', '/api/drive/folders', owner, {
      requestId,
      name: '다른 이름',
    });
    assert.equal(reused.status, 409);
    assert.equal(reused.json().reason, 'request_reused');
    const taken = await api.request('POST', '/api/drive/folders', owner, {
      requestId: randomUUID(),
      name: `기획 ${mark}`.toUpperCase(),
    });
    assert.equal(taken.status, 409, taken.text);
    assert.equal(taken.json().reason, 'name_taken');
    const bad = await api.request('POST', '/api/drive/folders', owner, {
      requestId: randomUUID(),
      name: 'a/b',
    });
    assert.equal(bad.status, 422);
    const root = await list();
    assert.equal(root.folder, null);
    assert.ok(root.folders.some((f: Json) => f.id === first.id));
  });

  test('안 보기 · 경로 · 깊이 8단계 · 자기 안으로 옮기기 422', async () => {
    let parent = await folder(`깊이 ${mark}`);
    const top = parent;
    const chain = [parent];
    const at = (i: number) => chain[i] as Json;
    for (let i = 2; i <= 8; i++) {
      parent = await folder(`단계 ${i}`, { parentId: parent.id });
      chain.push(parent);
    }
    const ninth = await api.request('POST', '/api/drive/folders', owner, {
      requestId: randomUUID(),
      name: '아홉',
      parentId: parent.id,
    });
    assert.equal(ninth.status, 422, ninth.text);
    assert.equal(ninth.json().reason, 'too_deep');
    const inside = await list(`?folderId=${at(2).id}`);
    assert.deepEqual(
      inside.path.map((p: Json) => p.id),
      chain.slice(0, 3).map((f) => f.id),
    );
    assert.deepEqual(
      inside.folders.map((f: Json) => f.id),
      [at(3).id],
    );
    const cycle = await api.request('PATCH', `/api/drive/folders/${top.id}`, owner, {
      version: top.version,
      parentId: at(4).id,
    });
    assert.equal(cycle.status, 422);
    assert.equal(cycle.json().reason, 'cycle');
    // 높이 7(2~8단계)인 것을 2단계 폴더 아래로 옮기면 9단계
    const other = await folder(`다른 ${mark}`);
    const otherChild = await folder('둘째', { parentId: other.id });
    const deep = await api.request('PATCH', `/api/drive/folders/${at(1).id}`, owner, {
      version: at(1).version,
      parentId: otherChild.id,
    });
    assert.equal(deep.status, 422, deep.text);
    assert.equal(deep.json().reason, 'too_deep');
    const moved = ok(
      await api.request('PATCH', `/api/drive/folders/${at(5).id}`, owner, {
        version: at(5).version,
        parentId: other.id,
        name: '옮긴 폴더',
      }),
    );
    assert.equal(moved.parentId, other.id);
    assert.equal(moved.name, '옮긴 폴더');
    const stale = await api.request('PATCH', `/api/drive/folders/${at(5).id}`, owner, {
      version: at(5).version,
      name: '낡은 버전',
    });
    assert.equal(stale.status, 409);
    const toRoot = ok(
      await api.request('PATCH', `/api/drive/folders/${moved.id}`, owner, {
        version: moved.version,
        parentId: null,
      }),
    );
    assert.equal(toRoot.parentId, null);
  });

  test('휴지통: 안은 함께 숨고 404, 되살리기 · 되살릴 때 이름이 겹치면 409', async () => {
    const box = await folder(`휴지통 ${mark}`);
    const child = await folder('안쪽', { parentId: box.id });
    const trashed = ok(
      await api.request('POST', `/api/drive/folders/${box.id}/trash`, owner, {
        version: box.version,
      }),
    );
    assert.ok(trashed.deletedAt);
    assert.equal((await api.get(`/api/drive?folderId=${child.id}`, owner)).status, 404);
    assert.ok(!(await list()).folders.some((f: Json) => f.id === box.id));
    const tree = ok(await api.get('/api/drive/folders', owner));
    assert.ok(!tree.folders.some((f: Json) => f.id === child.id), '나무에서도 숨는다');
    assert.equal(typeof tree.usedBytes, 'number');
    assert.ok(tree.maxBytes > 0);
    assert.equal(tree.fileMaxBytes, 100 * 1024 * 1024);
    const trash = ok(await api.get('/api/drive/trash', owner));
    assert.ok(trash.folders.some((f: Json) => f.id === box.id));
    const inTrash = await api.request('POST', '/api/drive/folders', owner, {
      requestId: randomUUID(),
      name: '못 만듦',
      parentId: box.id,
    });
    assert.equal(inTrash.status, 404);
    const same = await folder(`휴지통 ${mark}`);
    const clash = await api.request('POST', `/api/drive/folders/${box.id}/restore`, owner, {
      version: trashed.version,
    });
    assert.equal(clash.status, 409);
    assert.equal(clash.json().reason, 'name_taken');
    ok(
      await api.request('PATCH', `/api/drive/folders/${same.id}`, owner, {
        version: same.version,
        name: `휴지통 ${mark} 새것`,
      }),
    );
    const back = ok(
      await api.request('POST', `/api/drive/folders/${box.id}/restore`, owner, {
        version: trashed.version,
      }),
    );
    assert.equal(back.deletedAt, null);
    assert.equal((await list(`?folderId=${child.id}`)).folder.id, child.id);
  });

  test('프로젝트 폴더: 없으면 missing, 프로젝트마다 하나', async () => {
    const projectId = randomUUID();
    const none = await list(`?projectId=${projectId}`);
    assert.equal(none.missing, true);
    const made = await folder(`프로젝트 ${mark}`, { projectId });
    assert.equal(made.projectId, projectId);
    const found = await list(`?projectId=${projectId}`);
    assert.equal(found.missing, false);
    assert.equal(found.folder.id, made.id);
    const twice = await api.request('POST', '/api/drive/folders', owner, {
      requestId: randomUUID(),
      name: `프로젝트 둘 ${mark}`,
      projectId,
    });
    assert.equal(twice.status, 409);
    assert.equal(twice.json().reason, 'project_folder');
  });

  test('프로젝트 폴더 자동 (F1): 만들면 폴더 + 하위 다섯, 이름이 겹치면 " · 프로젝트", 휴지통에 보낸 것은 다시 만들지 않는다', async () => {
    const drain = async () => {
      const worker = api.service(OutboxWorker);
      for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
    };
    const project = async (name: string) =>
      ok(
        await api.request('POST', '/api/projects', owner, {
          requestId: randomUUID(),
          kind: 'plain',
          name,
        }),
        201,
      );

    // 맨 위에 같은 이름의 폴더가 먼저 있으면 " · 프로젝트"
    const name = `자동 ${mark}`;
    await folder(name);
    const made = await project(name);
    await drain();
    const found = await list(`?projectId=${made.id}`);
    assert.equal(found.missing, false);
    assert.equal(found.folder.name, `${name} · 프로젝트`);
    assert.deepEqual(
      found.folders.map((f: Json) => f.name).sort(),
      ['기타', '디자인', '문서', '영상', '코드'].sort(),
    );

    // 다시 고쳐도 하나 그대로
    const renamed = ok(
      await api.request('PATCH', `/api/projects/${made.id}`, owner, {
        version: made.version,
        description: '고침',
      }),
    );
    await drain();
    assert.equal((await list(`?projectId=${made.id}`)).folder.id, found.folder.id);

    // 관리자가 휴지통에 보내면 프로젝트를 고쳐도 다시 만들지 않는다 (원칙 3)
    ok(
      await api.request('POST', `/api/drive/folders/${found.folder.id}/trash`, owner, {
        version: found.folder.version,
      }),
    );
    ok(
      await api.request('PATCH', `/api/projects/${made.id}`, owner, {
        version: renamed.version,
        description: '또',
      }),
    );
    await drain();
    assert.equal((await list(`?projectId=${made.id}`)).missing, true);
  });

  test('프로젝트 파일로 비추기 (F2): 작업 결과물 버전이 프로젝트 폴더의 파일이 되고, 관리자가 고치면 멈춘다', async () => {
    const drain = async () => {
      const worker = api.service(OutboxWorker);
      for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
    };
    const made = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: `비추기 ${mark}`,
      }),
      201,
    );
    await drain();
    const top = await list(`?projectId=${made.id}`);
    const docs = top.folders.find((f: Json) => f.name === '문서');
    const room = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'browser',
        name: `조사 ${mark}`,
        projectId: made.id,
      }),
      201,
    );
    const item = ok(
      await api.request('POST', `/api/rooms/${room.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '조사/정리',
        body: '첫 본문',
      }),
      201,
    );
    await drain();
    await drain();
    const inDocs = await list(`?folderId=${docs.id}`);
    const file = inDocs.files.find((f: Json) => f.name === '조사-정리');
    assert.ok(file, JSON.stringify(inDocs.files));
    assert.equal(file.kind, 'doc');

    // 원본의 새 버전 → 같은 파일의 새 버전 (두 번 와도 하나)
    const next = ok(
      await api.request('POST', `/api/room-items/${item.id}/versions`, owner, {
        version: item.version,
        body: '둘째 본문',
      }),
      201,
    );
    await drain();
    await drain();
    const after = (await list(`?folderId=${docs.id}`)).files.find((f: Json) => f.id === file.id);
    assert.equal(after.revision, 2);

    // 관리자가 그 문서에 버전을 저장하면 그 뒤로는 비추지 않는다 (원칙 3)
    ok(
      await api.request('POST', `/api/drive/files/${file.id}/doc-revisions`, owner, {
        version: after.version,
        body: '내가 고침',
      }),
      201,
    );
    ok(
      await api.request('POST', `/api/room-items/${item.id}/versions`, owner, {
        version: next.version,
        body: '셋째 본문',
      }),
      201,
    );
    await drain();
    await drain();
    const kept = (await list(`?folderId=${docs.id}`)).files.find((f: Json) => f.id === file.id);
    assert.equal(kept.revision, 3);
  });
  test('비추기 경합 (2026-12-13): 작업 결과물 이벤트가 프로젝트 이벤트보다 먼저 와도 폴더를 갖추고 비춘다, 이름이 없으면 만들지 않는다', async () => {
    const worker = api.service(OutboxWorker);
    const drain = async () => {
      for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
    };
    await drain();
    const made = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'plain',
        name: `경합 ${mark}`,
      }),
      201,
    );
    // task.project.changed는 아직 처리하지 않았다: 프로젝트 폴더가 없다
    assert.equal((await list(`?projectId=${made.id}`)).missing, true);
    const own = await folder(`공간 ${mark}`);
    const [row] = await api.service(Database).sql<{ space_id: string }[]>`
      SELECT space_id FROM drive.folders WHERE id = ${own.id}`;
    const spaceId = String(row?.space_id);
    const filed = (projectId: string, projectName: string | null, title: string) =>
      new DomainEvent('workshop.item.filed', 1, spaceId, {
        projectId,
        projectName,
        roomId: randomUUID(),
        itemId: randomUUID(),
        n: 1,
        title,
        itemKind: 'post',
        mime: null,
        sizeBytes: 12,
        blobHash: null,
        body: '먼저 온 본문',
        byKind: 'agent',
      });
    const mirrors = api.service(RoomMirrorHandler);

    // 이름이 있으면 폴더부터 갖추고 그 문서 폴더에 비춘다
    await mirrors.handle(filed(made.id, `경합 ${mark}`, '먼저 온 글'));
    const top = await list(`?projectId=${made.id}`);
    assert.equal(top.missing, false);
    const docs = top.folders.find((f: Json) => f.name === '문서');
    assert.deepEqual(
      (await list(`?folderId=${docs.id}`)).files.map((f: Json) => f.name),
      ['먼저 온 글'],
    );

    // 늦게 온 프로젝트 이벤트는 폴더를 하나 더 만들지 않는다
    await drain();
    const roots = (await list()).folders.filter((f: Json) => f.name.startsWith(`경합 ${mark}`));
    assert.equal(roots.length, 1, JSON.stringify(roots));
    assert.equal((await list(`?folderId=${docs.id}`)).files.length, 1);

    // 이름이 없으면(보관한 프로젝트) 폴더를 만들지 않고 비추지도 않는다
    const archived = randomUUID();
    await mirrors.handle(filed(archived, null, '보관한 곳의 글'));
    assert.equal((await list(`?projectId=${archived}`)).missing, true);
  });
});
