import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';
import { AgentLogins, Database, OutboxWorker } from '../../platform';
import { ModaBrowserGateway } from './moda-browser.gateway';
import { PenpotMcpGateway } from './penpot-mcp.gateway';

// Penpot 맞추기 (작업장 W2c, docs/작업장.md 13.7): 진짜 Penpot 없이 시험 안의 가짜 Penpot RPC 서버로.
//   설정(토큰 · 연결 확인) → 디자인 작업 Penpot로 열기(팀 · 프로젝트 만들기 + 참여한 회원 초대) → 회원은 초대 받기 화면 →
//   팀에 들어오면 프로젝트로 → 권한 바꾸기 · 빼기가 팀에 간다. 회원의 Penpot 로그인(OIDC)은 디자인 작업에 참여해야

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

const TOKEN = 'penpot-access-token-good';
const OWNER_PROFILE = '11111111-1111-4111-8111-111111111111';
/** Moda 에이전트의 Penpot 토큰 · 프로필 (W3f-0, 가짜 서버 브라우저가 받아 온 것처럼) */
const MODA_TOKEN = 'penpot-moda-token-good';
const MODA_PROFILE = '22222222-2222-4222-8222-222222222222';

/** 1×1 PNG (썸네일) */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** 가짜 Penpot: 팀마다 멤버 · 초대, 프로젝트마다 파일 (W2d). 토큰이 맞아야 답한다 */
class FakePenpot {
  readonly teams = new Map<string, { members: Json[]; invites: Json[] }>();
  /** 프로젝트 id → 파일들 (id · name · revn · thumbnailId) */
  readonly projects = new Map<string, Json[]>();
  /** assets/by-id/<id> → 내용 */
  readonly assets = new Map<string, Buffer>();
  readonly calls: string[] = [];
  /** 이 파일의 이름 바꾸기는 실패 (K2c 되돌리기 시험) */
  failRename: string | null = null;
  /** Moda가 남긴 댓글 스레드 (W3f-1) */
  readonly threads: Json[] = [];
  private server: Server | null = null;
  origin = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => {
        body += c.toString();
      });
      req.on('end', () => {
        if (req.method === 'GET' && String(req.url).startsWith('/assets/by-id/')) {
          const asset = this.assets.get(String(req.url).slice('/assets/by-id/'.length));
          if (!asset || req.headers.authorization !== `Token ${TOKEN}`) {
            res.writeHead(404);
            return res.end();
          }
          res.writeHead(200, { 'content-type': 'application/octet-stream' });
          return res.end(asset);
        }
        const method = String(req.url).replace('/api/main/methods/', '');
        this.calls.push(method);
        const send = (status: number, value: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(value === null ? '' : JSON.stringify(value));
        };
        const auth = req.headers.authorization === `Token ${TOKEN}`;
        if (req.headers.authorization === `Token ${MODA_TOKEN}`) {
          // Moda는 제 프로필 읽기와 초대 받기만 한다
          if (method === 'get-profile')
            return send(200, { id: MODA_PROFILE, email: AgentLogins.MODA_EMAIL });
          if (method === 'verify-token') {
            const token = String(JSON.parse(body || '{}').token);
            for (const [teamId, t] of this.teams)
              if (t.invites.some((i) => `invite-${i.email}` === token)) {
                this.accept(teamId, AgentLogins.MODA_EMAIL);
                return send(200, { iss: 'team-invitation', teamId });
              }
            return send(400, { type: 'validation', code: 'invalid-token' });
          }
          if (method === 'create-comment-thread') {
            this.threads.push(JSON.parse(body || '{}'));
            return send(200, { id: randomUUID() });
          }
          return send(403, { type: 'authorization' });
        }
        if (method === 'get-profile')
          return send(
            200,
            auth
              ? { id: OWNER_PROFILE, email: 'owner@penpot.test' }
              : { id: '00000000-0000-0000-0000-000000000000' },
          );
        if (!auth) return send(401, { type: 'authentication', code: 'authentication-required' });
        if (method === 'export-binfile') {
          // Penpot 2.x: 진행을 SSE로, 끝에 받을 주소
          const file = this.fileOf(String(JSON.parse(body || '{}').fileId));
          const id = randomUUID();
          this.assets.set(id, Buffer.from(`PK-penpot-${file.id}-${file.revn}`));
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: progress\ndata: {"section":"files"}\n\n');
          return res.end(`event: end\ndata: "${this.origin}/assets/by-id/${id}"\n\n`);
        }
        const params = JSON.parse(body || '{}') as Json;
        if (method === 'rename-file' && params.id === this.failRename)
          return send(500, { type: 'internal' });
        send(200, this.handle(method, params));
      });
    });
    await new Promise<void>((done) => this.server?.listen(0, '127.0.0.1', done));
    const at = this.server.address();
    this.origin = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
  }

  close(): void {
    this.server?.close();
  }

  team(id: string): { members: Json[]; invites: Json[] } {
    const t = this.teams.get(id);
    if (!t) throw new Error(`없는 팀 ${id}`);
    return t;
  }

  /** 회원이 초대를 받아 팀에 들어온 것처럼 */
  accept(teamId: string, email: string): void {
    const t = this.team(teamId);
    const inv = t.invites.find((i) => i.email === email);
    if (!inv) throw new Error('초대가 없어요');
    t.invites = t.invites.filter((i) => i !== inv);
    t.members.push({
      id: randomUUID(),
      email,
      isOwner: false,
      isAdmin: false,
      canEdit: inv.role === 'editor',
    });
  }

  /** 프로젝트에 파일 하나 (썸네일 있음) */
  addFile(projectId: string, name: string): Json {
    const thumbnailId = randomUUID();
    this.assets.set(thumbnailId, PNG);
    const file = {
      id: randomUUID(),
      name,
      revn: 1,
      modifiedAt: new Date().toISOString(),
      thumbnailId,
    };
    this.projects.set(projectId, [...(this.projects.get(projectId) ?? []), file]);
    return file;
  }

  private fileOf(id: string): Json {
    for (const files of this.projects.values()) {
      const found = files.find((f) => f.id === id);
      if (found) return found;
    }
    throw new Error(`없는 파일 ${id}`);
  }

  private handle(method: string, p: Json): unknown {
    if (method === 'get-project-files') return this.projects.get(String(p.projectId)) ?? [];
    if (method === 'create-team') {
      const id = randomUUID();
      this.teams.set(id, {
        members: [{ id: OWNER_PROFILE, email: 'owner@penpot.test', isOwner: true, canEdit: true }],
        invites: [],
      });
      return { id, name: p.name };
    }
    if (method === 'create-file') {
      // room_design_new (2026-12-07): 프로젝트에 빈 파일
      const made = {
        id: randomUUID(),
        name: String(p.name),
        revn: 0,
        modifiedAt: '',
        thumbnailId: null,
      };
      const files = this.projects.get(String(p.projectId)) ?? [];
      files.push(made);
      this.projects.set(String(p.projectId), files);
      return made;
    }
    if (method === 'duplicate-file') {
      // W3f-1: 사본 파일 "<이름> · AI 제안"
      for (const files of this.projects.values())
        if (files.some((f) => f.id === p.fileId)) {
          const copy = {
            id: randomUUID(),
            name: p.name,
            revn: 1,
            modifiedAt: '',
            thumbnailId: null,
          };
          files.push(copy);
          return copy;
        }
      throw new Error('없는 파일');
    }
    if (method === 'rename-file') {
      // K2c: 원본 · 사본 이름 맞바꾸기
      const file = this.fileOf(String(p.id));
      file.name = p.name;
      return null;
    }
    if (method === 'create-project') {
      const id = randomUUID();
      this.projects.set(id, []);
      return { id, teamId: p.teamId };
    }
    const t = this.team(String(p.teamId));
    switch (method) {
      case 'get-team-members':
        return t.members;
      case 'get-team-invitations':
        return t.invites.map((i) => ({ ...i, expired: false }));
      case 'create-team-invitations':
        for (const email of p.emails as string[]) {
          t.invites = t.invites.filter((i) => i.email !== email);
          t.invites.push({ email, role: p.role });
        }
        return null;
      case 'get-team-invitation-token':
        return { token: `invite-${p.email}` };
      case 'update-team-member-role': {
        const m = t.members.find((x) => x.id === p.memberId);
        if (m) m.canEdit = p.role === 'editor';
        return null;
      }
      case 'update-team-invitation-role': {
        const i = t.invites.find((x) => x.email === p.email);
        if (i) i.role = p.role;
        return null;
      }
      case 'delete-team-member':
        t.members = t.members.filter((x) => x.id !== p.memberId);
        return null;
      case 'delete-team-invitation':
        t.invites = t.invites.filter((x) => x.email !== p.email);
        return null;
      default:
        throw new Error(`모르는 RPC ${method}`);
    }
  }
}

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;
let worker: OutboxWorker;
const penpot = new FakePenpot();
const mark = randomUUID().slice(0, 6);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

const tokenOf = (link: string): string => String(new URL(link, 'http://x').searchParams.get('t'));

async function room(kind: string): Promise<Json> {
  return ok(
    await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind,
      name: `Penpot ${mark}`,
    }),
    201,
  );
}

/** 초대하고 받은 회원 */
async function join(roomId: string, name: string, role: string): Promise<[TestUser, Json]> {
  const sent = ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email: MemberSite.emailOf(name),
      role,
    }),
    201,
  );
  const member = await site.reader(name);
  ok(await api.request('POST', '/api/w/invites/accept', member, { token: tokenOf(sent.link) }));
  return [member, sent.grant];
}

before(async () => {
  await penpot.start();
  process.env.MOIDA_PENPOT_URL = penpot.origin;
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
  worker = api.service(OutboxWorker);
});
after(async () => {
  await api.close();
  penpot.close();
});

describe('Penpot 설정', () => {
  test('관리자만, 토큰 넣기 · 연결 확인 · 틀린 토큰', async () => {
    assert.notEqual((await api.get('/api/penpot-settings')).status, 200);
    const first = ok(await api.get('/api/penpot-settings', owner));
    assert.equal(first.url, penpot.origin);
    assert.equal(first.tokenSet, false);
    const bad = ok(
      await api.request('PUT', '/api/penpot-settings', owner, {
        token: 'wrong-token-value',
        version: first.version,
      }),
    );
    assert.equal(bad.tokenSet, true);
    assert.equal(JSON.stringify(bad).includes('wrong-token-value'), false, '토큰은 나가지 않는다');
    const checkedBad = ok(await api.request('POST', '/api/penpot-settings/check', owner));
    assert.ok(checkedBad.error);
    const good = ok(
      await api.request('PUT', '/api/penpot-settings', owner, {
        token: TOKEN,
        version: checkedBad.version,
      }),
    );
    const stale = await api.request('PUT', '/api/penpot-settings', owner, {
      token: TOKEN,
      version: checkedBad.version,
    });
    assert.equal(stale.status, 409, stale.text);
    const checked = ok(await api.request('POST', '/api/penpot-settings/check', owner));
    assert.equal(checked.profileEmail, 'owner@penpot.test');
    assert.equal(checked.error, null);
    assert.ok(good.version < checked.version);
  });
});

/** 화면의 "Penpot로 열기": 맞추기(POST) 뒤 열기(GET, 읽기만) */
async function openPenpot(roomId: string, who: TestUser) {
  const synced = await api.request('POST', `/api/rooms/${roomId}/penpot/sync`, who);
  assert.equal(synced.status, 204, synced.text);
  return api.get(`/api/rooms/${roomId}/penpot`, who);
}

describe('Penpot로 열기 · 맞추기', () => {
  test('디자인이 아닌 작업은 422, 참여하지 않은 회원은 404', async () => {
    const browser = await room('browser');
    const res = await api.get(`/api/rooms/${browser.id}/penpot`, owner);
    assert.equal(res.status, 422, res.text);
    assert.equal(res.json().reason, 'room_kind');
    const design = await room('design');
    const stranger = await site.reader(`Stranger${mark}`);
    assert.equal((await api.get(`/api/rooms/${design.id}/penpot`, stranger)).status, 404);
  });

  test('관리자가 열면 팀 · 프로젝트, 회원은 초대 받기 → 들어오면 프로젝트, 권한 · 빼기가 팀에 간다', async () => {
    const r = await room('design');
    const name = `Pen${mark}`;
    const email = MemberSite.emailOf(name);
    const [member, grant] = await join(r.id, name, 'edit');
    const teamsBefore = penpot.teams.size;
    await drain();
    assert.equal(penpot.teams.size, teamsBefore, '팀은 처음 열 때 만든다');

    // GET은 읽기만: 맞추기 전에는 409, 팀을 만들지 않는다 (GET 정리 G4)
    const early = await api.get(`/api/rooms/${r.id}/penpot`, owner);
    assert.equal(early.status, 409, early.text);
    assert.equal(early.json().reason, 'penpot_not_ready');
    assert.equal(penpot.teams.size, teamsBefore);
    const opened = await openPenpot(r.id, owner);
    assert.equal(opened.status, 302, opened.text);
    const project = new URL(opened.location ?? '');
    assert.equal(project.origin, penpot.origin);
    const teamId = new URLSearchParams(project.hash.split('?')[1]).get('team-id') ?? '';
    assert.deepEqual(
      penpot.team(teamId).invites.map((i) => [i.email, i.role]),
      [[email, 'editor']],
    );
    // 다시 열어도 팀은 하나
    const before = penpot.teams.size;
    assert.equal((await openPenpot(r.id, owner)).status, 302);
    assert.equal(penpot.teams.size, before);

    const invited = await api.get(`/api/rooms/${r.id}/penpot`, member);
    assert.equal(invited.status, 302, invited.text);
    assert.ok(String(invited.location).includes('#/auth/verify-token?token='));
    penpot.accept(teamId, email);
    const inside = await openPenpot(r.id, member);
    assert.ok(String(inside.location).includes('#/dashboard/files?team-id='));

    const listed = ok(await api.get('/api/penpot-settings', owner));
    const line = (listed.members as Json[]).find((m) => m.roomId === r.id) ?? {};
    assert.equal(line.joined, true);
    assert.equal(line.role, 'editor');
    assert.equal(line.email, email);

    // 회원의 Penpot 로그인: 디자인 작업에 참여했으니 코드가 나온다
    const login = await api.get(
      `/oidc/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: 'penpot',
        redirect_uri: `${penpot.origin}/api/auth/oidc/callback`,
        scope: 'openid email',
      })}`,
      member,
    );
    assert.ok(new URL(login.location ?? '').searchParams.get('code'), login.location ?? '');

    const lines = ok(await api.get(`/api/grants?room=${r.id}`, owner)).items as Json[];
    const now = lines.find((g) => g.id === grant.id) ?? {};
    const changed = ok(
      await api.request('PATCH', `/api/grants/${grant.id}`, owner, {
        version: now.version,
        role: 'view',
      }),
    );
    await drain();
    const m = penpot.team(teamId).members.find((x) => x.email === email);
    assert.equal(m?.canEdit, false, 'view → viewer');
    ok(
      await api.request('PATCH', `/api/grants/${grant.id}`, owner, {
        version: changed.version,
        remove: true,
      }),
    );
    await drain();
    assert.equal(
      penpot.team(teamId).members.some((x) => x.email === email),
      false,
      '참여를 빼면 팀에서도',
    );
    assert.ok(
      penpot.team(teamId).members.some((x) => x.isOwner),
      '관리자(owner)는 그대로',
    );
    const after = ok(await api.get('/api/penpot-settings', owner));
    assert.equal(
      (after.members as Json[]).some((x) => x.roomId === r.id),
      false,
    );
  });
});

describe('Penpot 파일 가져오기 (W2d)', () => {
  test('보기는 목록만, 고칠 권한은 가져오기, 같은 revn은 409, 새 revn은 새 판, .penpot 묶음 내려받기', async () => {
    const setting = ok(await api.get('/api/penpot-settings', owner));
    ok(
      await api.request('PUT', '/api/penpot-settings', owner, {
        token: TOKEN,
        version: setting.version ?? null,
      }),
    );
    const blog = await room('browser');
    const blogFiles = await api.get(`/api/rooms/${blog.id}/penpot/files`, owner);
    assert.equal(blogFiles.status, 422, blogFiles.text);
    assert.equal(blogFiles.json().reason, 'room_kind');

    const r = await room('design');
    const [viewer] = await join(r.id, `PenView${mark}`, 'view');
    const [editor] = await join(r.id, `PenEdit${mark}`, 'edit');
    const notYet = await api.get(`/api/rooms/${r.id}/penpot/files`, owner);
    assert.equal(notYet.status, 404, 'Penpot에서 연 적 없는 작업');
    const opened = await openPenpot(r.id, owner);
    const hash = new URL(opened.location ?? '').hash;
    const projectId = new URLSearchParams(hash.split('?')[1]).get('project-id') ?? '';
    const file = penpot.addFile(projectId, '첫 화면');

    assert.notEqual((await api.get(`/api/rooms/${r.id}/penpot/files`)).status, 200, '방문자');
    const listed = ok(await api.get(`/api/rooms/${r.id}/penpot/files`, viewer));
    assert.deepEqual(
      (listed.files as Json[]).map((f) => [f.fileId, f.name, f.revn, f.itemId, f.newer]),
      [[file.id, '첫 화면', 1, null, true]],
    );
    const importOf = (who: TestUser, fileId: string, requestId = randomUUID()) =>
      api.request('POST', `/api/rooms/${r.id}/penpot/import`, who, { requestId, fileId });
    const denied = await importOf(viewer, file.id);
    assert.equal(denied.status, 403, denied.text);
    assert.equal((await importOf(editor, randomUUID())).status, 404, '이 작업의 파일이 아님');

    const requestId = randomUUID();
    const item = ok(await importOf(editor, file.id, requestId), 201);
    assert.equal(item.kind, 'penpot');
    assert.equal(item.penpotFileId, file.id);
    assert.equal(item.title, '첫 화면');
    const v1 = (item.versions as Json[])[0] ?? {};
    assert.equal(v1.penpotRevn, 1);
    assert.equal(v1.mime, 'image/png');
    assert.equal(v1.sourceBytes, `PK-penpot-${file.id}-1`.length);
    assert.equal(v1.byKind, 'member');
    const again = ok(await importOf(editor, file.id, requestId), 201);
    assert.equal(again.id, item.id, '같은 requestId는 처음 결과물');
    const same = await importOf(owner, file.id);
    assert.equal(same.status, 409, same.text);
    assert.equal(same.json().reason, 'penpot_same');

    file.revn = 4;
    file.name = '첫 화면 고침';
    const next = ok(await importOf(owner, file.id), 201);
    assert.equal(next.id, item.id);
    assert.deepEqual(
      (next.versions as Json[]).map((v) => [v.n, v.penpotRevn]),
      [
        [2, 4],
        [1, 1],
      ],
    );
    assert.equal(next.title, '첫 화면 고침', '제목은 Penpot 파일 이름을 따른다');
    const after = ok(await api.get(`/api/rooms/${r.id}/penpot/files`, owner));
    assert.deepEqual(
      (after.files as Json[]).map((f) => [f.itemId, f.lastRevn, f.newer]),
      [[item.id, 4, false]],
    );

    const latest = (next.versions as Json[])[0] ?? {};
    const source = await api.get(`/api/room-versions/${latest.id}/file?part=source`, viewer);
    assert.equal(source.status, 200, source.text);
    assert.equal(source.text, `PK-penpot-${file.id}-4`);
    assert.match(String(source.header('content-disposition')), /^attachment;.*\.penpot/);
    const preview = await api.get(`/api/room-versions/${latest.id}/file`, viewer);
    assert.equal(preview.status, 200);
    assert.equal(preview.header('content-type'), 'image/png');
    const stranger = await site.reader(`PenStranger${mark}`);
    assert.equal(
      (await api.get(`/api/room-versions/${latest.id}/file?part=source`, stranger)).status,
      404,
    );
  });
});

describe('Moda 에이전트의 Penpot 계정 (W3f-0)', () => {
  test('관리자만, 서버 브라우저 꺼짐 · 옛 Penpot은 422, 연결하면 토큰 없이 상태만, 디자인 작업 팀에 editor로 들어오고, 끊기', async () => {
    const browser = api.service(ModaBrowserGateway);
    const logins = api.service(AgentLogins);
    assert.notEqual((await api.request('POST', '/api/penpot-settings/moda')).status, 200);

    browser.reachable = async () => false;
    const off = await api.request('POST', '/api/penpot-settings/moda', owner);
    assert.equal(off.status, 422, off.text);
    assert.equal(off.json().reason, 'browser_off');

    let mcpKey: string | null = null;
    let spaceOfTicket: string | null = null;
    browser.reachable = async () => true;
    browser.login = async (origin, ticketed) => {
      assert.equal(origin, penpot.origin);
      const url = new URL(ticketed('http://moida.test/oidc/authorize?client_id=penpot'));
      assert.equal(url.searchParams.get('client_id'), 'penpot', '받은 승인 주소에 표만 더한다');
      spaceOfTicket = logins.take(String(url.searchParams.get('agent_ticket')), new Date());
      return { profileId: MODA_PROFILE, token: MODA_TOKEN, mcpKey };
    };
    const old = await api.request('POST', '/api/penpot-settings/moda', owner);
    assert.equal(old.status, 422, old.text);
    assert.equal(old.json().reason, 'penpot_old');
    assert.ok(spaceOfTicket, '로그인 표는 이 공간의 것');

    mcpKey = 'penpot-moda-mcp-key';
    const connected = ok(await api.request('POST', '/api/penpot-settings/moda', owner));
    assert.deepEqual(
      { ...connected.moda, checkedAt: null },
      { connected: true, profileId: MODA_PROFILE, mcpReady: true, checkedAt: null, error: null },
    );
    const text = JSON.stringify(connected);
    assert.equal(
      text.includes(MODA_TOKEN) || text.includes(mcpKey),
      false,
      '토큰 · 키는 나가지 않는다',
    );
    const checked = ok(await api.request('POST', '/api/penpot-settings/check', owner));
    assert.equal(checked.moda.error, null);

    // 디자인 작업을 열면 Moda가 editor로 팀에 (관리자 토큰으로 초대 → Moda 토큰으로 받기)
    const r = await room('design');
    const opened = await openPenpot(r.id, owner);
    assert.equal(opened.status, 302, opened.text);
    const teamId =
      new URLSearchParams(new URL(opened.location ?? '').hash.split('?')[1]).get('team-id') ?? '';
    const moda = penpot.team(teamId).members.find((m) => m.email === AgentLogins.MODA_EMAIL);
    assert.equal(moda?.canEdit, true);
    // 다시 맞춰도 그대로 (빼지 않는다)
    await openPenpot(r.id, owner);
    assert.equal(
      penpot.team(teamId).members.filter((m) => m.email === AgentLogins.MODA_EMAIL).length,
      1,
    );

    const forgot = ok(await api.request('DELETE', '/api/penpot-settings/moda', owner));
    assert.equal(forgot.moda.connected, false);
    assert.equal(forgot.moda.mcpReady, false);
  });
});

describe('AI 디자인 도구 (W3f-1)', () => {
  test('회원의 AI: 사본을 한 번 만들고 그 파일만 연다, 코드 실행은 남는다, 원본 보드에 Moda로 댓글, 글 결과물 · Moda 없음은 422', async () => {
    const browser = api.service(ModaBrowserGateway);
    const mcp = api.service(PenpotMcpGateway);
    const setting = ok(await api.get('/api/penpot-settings', owner));
    ok(
      await api.request('PUT', '/api/penpot-settings', owner, {
        token: TOKEN,
        version: setting.version ?? null,
      }),
    );
    const r = await room('design');
    const [editor] = await join(r.id, `PenAi${mark}`, 'edit');
    const opened = await openPenpot(r.id, owner);
    const params = new URLSearchParams(new URL(opened.location ?? '').hash.split('?')[1]);
    const file = penpot.addFile(params.get('project-id') ?? '', '앱 화면');
    const item = ok(
      await api.request('POST', `/api/rooms/${r.id}/penpot/import`, editor, {
        requestId: randomUUID(),
        fileId: file.id,
      }),
      201,
    );
    const { token: key } = ok(
      await api.request('POST', `/api/rooms/${r.id}/keys`, editor, {
        requestId: randomUUID(),
        label: '내 AI',
      }),
      201,
    );
    const call = async (name: string, args: Json): Promise<[boolean, Json, string]> => {
      const res = await api.mcp(key, 'tools/call', { name, arguments: args });
      assert.equal(res.status, 200, res.text);
      const result = res.json().result as Json;
      const text = ((result.content ?? []) as Json[]).map((c) => c.text ?? '').join(' ');
      return [Boolean(result.isError), result.structuredContent ?? {}, text];
    };

    // Moda가 연결되지 않았으면 422 moda_off
    const [offError, , offText] = await call('room_design', { item_id: item.id });
    assert.ok(offError);
    assert.match(offText, /Moda/);

    browser.reachable = async () => true;
    browser.login = async () => ({
      profileId: MODA_PROFILE,
      token: MODA_TOKEN,
      mcpKey: 'moda-mcp-key',
    });
    ok(await api.request('POST', '/api/penpot-settings/moda', owner));

    const opens: string[] = [];
    browser.openDesign = async (_origin, url) => {
      opens.push(url);
      return opens.length === 1;
    };
    const tools: [string, Json][] = [];
    mcp.tool = async (mcpKey, name, args) => {
      assert.equal(mcpKey, 'moda-mcp-key');
      tools.push([name, args]);
      if (name === 'execute_code' && String(args.code).includes('throw'))
        return { isError: true, text: 'Error: 없는 메서드', images: [] };
      if (name === 'export_shape')
        return { isError: false, text: '', images: [{ data: 'iVBO', mimeType: 'image/png' }] };
      return { isError: false, text: `${name} 결과`, images: [] };
    };

    const [lookError, look] = await call('room_design', { item_id: item.id });
    assert.ok(!lookError, JSON.stringify(look));
    assert.notEqual(look.aiFileId, file.id, '원본이 아니라 사본');
    const copy = (penpot.projects.get(params.get('project-id') ?? '') ?? []).find(
      (f) => f.id === look.aiFileId,
    );
    assert.equal(copy?.name, '앱 화면 · AI 제안');
    const listed = ok(await api.get(`/api/rooms/${r.id}/penpot/files`, editor));
    assert.deepEqual(
      (listed.files as Json[]).map((f) => [f.fileId, f.aiFor]),
      [
        [file.id, null],
        [look.aiFileId, item.id],
      ],
      '가져오기 목록에 사본은 AI 제안으로',
    );
    assert.match(String(opens[0]), new RegExp(`file-id=${look.aiFileId}`));
    // 처음 열 때 플러그인이 붙기를 기다린 뒤 개요
    assert.deepEqual(
      tools.map((t) => t[0]),
      ['high_level_overview', 'high_level_overview'],
    );

    const [codeError, ran] = await call('room_design_code', {
      item_id: item.id,
      code: 'penpot.createRectangle()',
      note: '사각형',
    });
    assert.ok(!codeError, JSON.stringify(ran));
    assert.equal(ran.ok, true);
    const [, failed] = await call('room_design_code', { item_id: item.id, code: 'throw 1' });
    assert.equal(failed.ok, false, 'Penpot의 실패는 도구 오류가 아니라 ok: false');
    assert.equal(penpot.calls.filter((c) => c === 'duplicate-file').length, 1, '사본은 한 번만');
    const runs = await api.service(Database).sql<
      { actor_kind: string; ok: boolean; note: string | null }[]
    >`
      SELECT actor_kind, ok, note FROM workshop.design_runs WHERE item_id = ${item.id} ORDER BY created_at`;
    assert.deepEqual(
      runs.map((x) => [x.actor_kind, x.ok, x.note]),
      [
        ['member', true, '사각형'],
        ['member', false, null],
      ],
    );

    const [, shot] = await call('room_design_shot', { item_id: item.id });
    assert.equal(shot.ok, true);
    const [, apiInfo] = await call('room_design_api', { type: 'Shape' });
    assert.equal(apiInfo.result, 'penpot_api_info 결과');

    const pageId = randomUUID();
    const boardId = randomUUID();
    const [commentError, comment] = await call('room_design_comment', {
      item_id: item.id,
      page_id: pageId,
      board_id: boardId,
      x: 10,
      y: 20,
      body: '제목이 잘려요',
    });
    assert.ok(!commentError, JSON.stringify(comment));
    const thread = penpot.threads.at(-1) ?? {};
    assert.deepEqual(
      [thread.fileId, thread.pageId, thread.frameId, thread.position, thread.content],
      [file.id, pageId, boardId, { x: 10, y: 20 }, '제목이 잘려요'],
      '원본 파일에 Moda의 토큰으로',
    );
    assert.deepEqual(comment.anchor, {
      penpot: { itemId: item.id, pageId, boardId, x: 10, y: 20 },
    });

    // 없는 결과물 · Penpot이 아닌 결과물
    const [missing, , missingText] = await call('room_design', { item_id: randomUUID() });
    assert.ok(missing);
    assert.match(missingText, /없는 결과물/);
    const html = await api.service(Database).sql<{ id: string }[]>`
      INSERT INTO workshop.items (space_id, room_id, kind, title, by_kind)
      SELECT space_id, id, 'draft', '시안', 'owner' FROM workshop.rooms WHERE id = ${r.id}
      RETURNING id`;
    const [notDesign, , notDesignText] = await call('room_design', {
      item_id: String(html[0]?.id),
    });
    assert.ok(notDesign);
    assert.match(notDesignText, /Penpot/);

    // 새 디자인을 Penpot에서 (room_design_new, 2026-12-07): 빈 파일 + 결과물 + AI 사본, 같은 request_id는 같은 파일
    const requestId = randomUUID();
    const [newError, made, newText] = await call('room_design_new', {
      request_id: requestId,
      name: '랜딩',
    });
    assert.ok(!newError, newText);
    const files = penpot.projects.get(params.get('project-id') ?? '') ?? [];
    assert.equal(files.find((f) => f.id === made.file_id)?.name, '랜딩');
    assert.equal(files.find((f) => f.id === made.copy_file_id)?.name, '랜딩 · AI 제안');
    const [, again] = await call('room_design_new', { request_id: requestId, name: '랜딩' });
    assert.deepEqual(again, made);
    assert.equal(penpot.calls.filter((c) => c === 'create-file').length, 1, '파일은 한 번만');
    const before = penpot.calls.filter((c) => c === 'duplicate-file').length;
    const [, drew] = await call('room_design_code', { item_id: made.item_id, code: 'penpot.root' });
    assert.equal(drew.ok, true);
    assert.equal(
      penpot.calls.filter((c) => c === 'duplicate-file').length,
      before,
      '사본을 다시 만들지 않는다',
    );
    assert.ok(String(opens.at(-1)).includes(`file-id=${made.copy_file_id}`));
  });
});

describe('AI 제안을 본 파일로 적용 (K2c)', () => {
  test('사람 · 고칠 권한만, 원본을 판으로 남기고 이름을 맞바꿔 사본이 본 파일, 이름 바꾸기 실패는 되돌림', async () => {
    const setting = ok(await api.get('/api/penpot-settings', owner));
    ok(
      await api.request('PUT', '/api/penpot-settings', owner, {
        token: TOKEN,
        version: setting.version ?? null,
      }),
    );
    const r = await room('design');
    const [editor] = await join(r.id, `PenApply${mark}`, 'edit');
    const [commenter] = await join(r.id, `PenApplyC${mark}`, 'comment');
    const opened = await openPenpot(r.id, owner);
    const projectId =
      new URLSearchParams(new URL(opened.location ?? '').hash.split('?')[1]).get('project-id') ??
      '';
    const main = penpot.addFile(projectId, '로그인 화면');
    const item = ok(
      await api.request('POST', `/api/rooms/${r.id}/penpot/import`, editor, {
        requestId: randomUUID(),
        fileId: main.id,
      }),
      201,
    );
    const applyOf = (who: TestUser, version: unknown, requestId = randomUUID()) =>
      api.request('POST', `/api/room-items/${item.id}/penpot/apply`, who, { requestId, version });

    const none = await applyOf(editor, item.version);
    assert.equal(none.status, 422, none.text);
    assert.equal(none.json().reason, 'no_ai_copy');

    // AI가 사본을 만들고 그린 것처럼 (W3f-1의 design_files 줄)
    const copy = penpot.addFile(projectId, '로그인 화면 · AI 제안');
    copy.revn = 3;
    await api.service(Database).sql`
      INSERT INTO workshop.design_files (id, space_id, room_id, item_id, ai_file_id)
      SELECT ${randomUUID()}, space_id, room_id, id, ${copy.id} FROM workshop.items WHERE id = ${item.id}`;
    const shown = ok(await api.get(`/api/room-items/${item.id}`, editor));
    assert.equal((shown.aiCopy as Json)?.fileId, copy.id);
    assert.equal((shown.aiCopy as Json)?.runs, 0);

    assert.notEqual((await applyOf(commenter, item.version)).status, 200, '댓글 권한');
    assert.equal((await applyOf(commenter, item.version)).status, 403);
    const stale = await applyOf(editor, Number(item.version) + 5);
    assert.equal(stale.status, 409, stale.text);

    // 이름 바꾸기가 실패하면 앞의 것을 되돌리고 502
    penpot.failRename = copy.id;
    main.revn = 2;
    const broken = await applyOf(editor, item.version);
    assert.equal(broken.status, 502, broken.text);
    assert.equal(broken.json().reason, 'penpot_apply');
    assert.equal(main.name, '로그인 화면', '원본 이름 되돌림');
    assert.equal(copy.name, '로그인 화면 · AI 제안');
    penpot.failRename = null;

    const before = ok(await api.get(`/api/room-items/${item.id}`, editor));
    const requestId = randomUUID();
    const applied = ok(await applyOf(editor, before.version, requestId));
    assert.equal(applied.penpotFileId, copy.id, '결과물이 사본을 가리킨다');
    assert.equal(applied.aiCopy, null);
    assert.equal(applied.title, '로그인 화면');
    assert.deepEqual(
      (applied.versions as Json[]).map((v) => [v.n, v.penpotRevn, v.note]),
      [
        [3, 3, 'AI 제안 적용'],
        [2, 2, ''],
        [1, 1, ''],
      ],
      '바뀐 원본을 먼저 판으로 남기고 사본의 판',
    );
    assert.equal(copy.name, '로그인 화면');
    assert.match(String(main.name), /^로그인 화면 · 이전 \(\d{4}-\d{2}-\d{2}\)$/);
    const again = ok(await applyOf(editor, before.version, requestId));
    assert.equal((again.versions as Json[]).length, 3, '같은 requestId는 처음 결과');
    const [row] = await api.service(Database).sql<
      { applied_by_kind: string; replaced_file_id: string }[]
    >`SELECT applied_by_kind, replaced_file_id FROM workshop.design_files WHERE item_id = ${item.id}`;
    assert.deepEqual([row?.applied_by_kind, row?.replaced_file_id], ['member', main.id]);
    const twice = await applyOf(owner, applied.version);
    assert.equal(twice.status, 422, '적용한 뒤에는 새 사본이 없다');
    assert.equal(twice.json().reason, 'no_ai_copy');
  });
});

describe('Penpot 화면 (U4c)', () => {
  test('관리자만 파일 목록 · 열기(본 파일 · AI 사본), 대화의 이 파일 참조에 작업이 붙는다', async () => {
    const setting = ok(await api.get('/api/penpot-settings', owner));
    ok(
      await api.request('PUT', '/api/penpot-settings', owner, {
        token: TOKEN,
        version: setting.version ?? null,
      }),
    );
    const r = await room('design');
    const opened = await openPenpot(r.id, owner);
    const projectId =
      new URLSearchParams(new URL(opened.location ?? '').hash.split('?')[1]).get('project-id') ??
      '';
    const main = penpot.addFile(projectId, `화면 목록 ${mark}`);
    const item = ok(
      await api.request('POST', `/api/rooms/${r.id}/penpot/import`, owner, {
        requestId: randomUUID(),
        fileId: main.id,
      }),
      201,
    );

    assert.equal((await api.get('/api/design-files')).status, 403);
    const [member] = await join(r.id, `PenScreen${mark}`, 'edit');
    assert.equal((await api.get('/api/design-files', member)).status, 403);
    const list = ok(await api.get('/api/design-files', owner));
    assert.equal(list.connected, true);
    const line = (list.files as Json[]).find((f) => f.itemId === item.id);
    assert.equal(line?.roomId, r.id);
    assert.equal(line?.hasFile, true);
    assert.equal(line?.hasAiCopy, false);

    const open = await api.get(`/api/design-files/${item.id}/open`, owner);
    assert.equal(open.status, 302, open.text);
    assert.match(String(open.location), /#\/workspace\?team-id=[0-9a-f-]+&file-id=/);
    assert.ok(String(open.location).includes(`file-id=${main.id}`));
    const noCopy = await api.get(`/api/design-files/${item.id}/open?copy=1`, owner);
    assert.equal(noCopy.status, 409, noCopy.text);
    assert.equal(noCopy.json().reason, 'no_ai_copy');
    assert.equal((await api.get(`/api/design-files/${randomUUID()}/open`, owner)).status, 404);
    assert.equal((await api.get(`/api/design-files/${item.id}/open`, member)).status, 403);

    const copy = penpot.addFile(projectId, `화면 목록 ${mark} · AI 제안`);
    await api.service(Database).sql`
      INSERT INTO workshop.design_files (id, space_id, room_id, item_id, ai_file_id)
      SELECT ${randomUUID()}, space_id, room_id, id, ${copy.id} FROM workshop.items WHERE id = ${item.id}`;
    const withCopy = ok(await api.get('/api/design-files', owner));
    assert.equal((withCopy.files as Json[]).find((f) => f.itemId === item.id)?.hasAiCopy, true);
    const ai = await api.get(`/api/design-files/${item.id}/open?copy=1`, owner);
    assert.equal(ai.status, 302, ai.text);
    assert.ok(String(ai.location).includes(`file-id=${copy.id}`));

    const unknown = await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '이 파일 고쳐줘',
      refs: [{ kind: 'design', id: randomUUID() }],
    });
    assert.equal(unknown.status, 422, unknown.text);
    const said = `이 파일의 버튼 정리 ${mark}`;
    ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: said,
        refs: [{ kind: 'design', id: item.id }],
      }),
      201,
    );
    const [task] = await api.service(Database).sql<{ payload: Json }[]>`
      SELECT payload FROM task.tasks WHERE payload::text LIKE ${`%${item.id}%`} ORDER BY id DESC LIMIT 1`;
    const ref = (task?.payload.refs as Json[])?.[0];
    assert.deepEqual([ref?.kind, ref?.id, ref?.room], ['design', item.id, r.id]);
  });
});
