import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';
import { OutboxWorker } from '../../platform';

// Penpot 맞추기 (작업장 W2c, docs/작업장.md 13.7): 진짜 Penpot 없이 시험 안의 가짜 Penpot RPC 서버로.
//   설정(토큰 · 연결 확인) → 디자인 작업 Penpot로 열기(팀 · 프로젝트 만들기 + 참여한 회원 초대) → 회원은 초대 받기 화면 →
//   팀에 들어오면 프로젝트로 → 권한 바꾸기 · 빼기가 팀에 간다. 회원의 Penpot 로그인(OIDC)은 디자인 작업에 참여해야

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

const TOKEN = 'penpot-access-token-good';
const OWNER_PROFILE = '11111111-1111-4111-8111-111111111111';

/** 가짜 Penpot: 팀마다 멤버 · 초대. 토큰이 맞아야 답한다 */
class FakePenpot {
  readonly teams = new Map<string, { members: Json[]; invites: Json[] }>();
  readonly calls: string[] = [];
  private server: Server | null = null;
  origin = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => {
        body += c.toString();
      });
      req.on('end', () => {
        const method = String(req.url).replace('/api/main/methods/', '');
        this.calls.push(method);
        const send = (status: number, value: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(value === null ? '' : JSON.stringify(value));
        };
        const auth = req.headers.authorization === `Token ${TOKEN}`;
        if (method === 'get-profile')
          return send(
            200,
            auth
              ? { id: OWNER_PROFILE, email: 'owner@penpot.test' }
              : { id: '00000000-0000-0000-0000-000000000000' },
          );
        if (!auth) return send(401, { type: 'authentication', code: 'authentication-required' });
        send(200, this.handle(method, JSON.parse(body || '{}') as Json));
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

  private handle(method: string, p: Json): unknown {
    if (method === 'create-team') {
      const id = randomUUID();
      this.teams.set(id, {
        members: [{ id: OWNER_PROFILE, email: 'owner@penpot.test', isOwner: true, canEdit: true }],
        invites: [],
      });
      return { id, name: p.name };
    }
    if (method === 'create-project') return { id: randomUUID(), teamId: p.teamId };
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
let site: SearchSite;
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
      email: SearchSite.emailOf(name),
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
  site = await SearchSite.open(api, owner);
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

describe('Penpot로 열기 · 맞추기', () => {
  test('블로그 작업은 422, 참여하지 않은 회원은 404', async () => {
    const blog = await room('blog');
    const res = await api.get(`/api/rooms/${blog.id}/penpot`, owner);
    assert.equal(res.status, 422, res.text);
    assert.equal(res.json().reason, 'room_kind');
    const design = await room('design');
    const stranger = await site.reader(`Stranger${mark}`);
    assert.equal((await api.get(`/api/rooms/${design.id}/penpot`, stranger)).status, 404);
  });

  test('관리자가 열면 팀 · 프로젝트, 회원은 초대 받기 → 들어오면 프로젝트, 권한 · 빼기가 팀에 간다', async () => {
    const r = await room('design');
    const name = `Pen${mark}`;
    const email = SearchSite.emailOf(name);
    const [member, grant] = await join(r.id, name, 'edit');
    const teamsBefore = penpot.teams.size;
    await drain();
    assert.equal(penpot.teams.size, teamsBefore, '팀은 처음 열 때 만든다');

    const opened = await api.get(`/api/rooms/${r.id}/penpot`, owner);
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
    assert.equal((await api.get(`/api/rooms/${r.id}/penpot`, owner)).status, 302);
    assert.equal(penpot.teams.size, before);

    const invited = await api.get(`/api/rooms/${r.id}/penpot`, member);
    assert.equal(invited.status, 302, invited.text);
    assert.ok(String(invited.location).includes('#/auth/verify-token?token='));
    penpot.accept(teamId, email);
    const inside = await api.get(`/api/rooms/${r.id}/penpot`, member);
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
        redirect_uri: `${penpot.origin}/api/auth/oauth/oidc/callback`,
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
