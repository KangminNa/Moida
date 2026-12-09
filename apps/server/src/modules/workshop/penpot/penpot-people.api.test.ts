import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { AgentLogins } from '../../platform';

// Penpot 사람 칸 (2026-12-09, docs/작업장.md 20장): 관리자가 디자인 작업의 Penpot 팀에 사람을 직접 둔다.
//   방문자 · write 기기는 못 하고, 관리자는 초대(받기 링크) · 역할 · 빼기. Moda 에이전트 · 팀 주인은 바꾸지 못한다.
//   진짜 Penpot 없이 시험 안의 가짜 Penpot RPC 서버로

// biome-ignore lint/suspicious/noExplicitAny: 가짜 Penpot의 JSON
type Json = Record<string, any>;

const TOKEN = 'penpot-people-token';

/** 가짜 Penpot: 팀 만들기 · 멤버 · 초대만 */
class FakePenpot {
  readonly teams = new Map<string, { members: Json[]; invites: Json[] }>();
  private server: Server | null = null;
  origin = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => {
        body += c.toString();
      });
      req.on('end', () => {
        const send = (status: number, value: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(value === null ? '' : JSON.stringify(value));
        };
        if (req.headers.authorization !== `Token ${TOKEN}`)
          return send(401, { type: 'authentication' });
        const method = String(req.url).replace('/api/main/methods/', '');
        if (method === 'get-profile') return send(200, { id: randomUUID(), email: 'o@p.test' });
        try {
          send(200, this.handle(method, JSON.parse(body || '{}')));
        } catch (e) {
          send(400, { type: 'validation', code: String(e) });
        }
      });
    });
    await new Promise<void>((done) => this.server?.listen(0, '127.0.0.1', done));
    const at = this.server.address();
    this.origin = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
  }

  close(): void {
    this.server?.close();
  }

  /** 초대 받은 사람이 Penpot 자체 계정으로 들어온 것처럼 */
  accept(email: string): void {
    for (const t of this.teams.values()) {
      const inv = t.invites.find((i) => i.email === email);
      if (!inv) continue;
      t.invites = t.invites.filter((i) => i !== inv);
      t.members.push({ id: randomUUID(), email, name: 'Kim', canEdit: inv.role === 'editor' });
    }
  }

  private handle(method: string, p: Json): unknown {
    if (method === 'create-team') {
      const id = randomUUID();
      this.teams.set(id, {
        members: [{ id: randomUUID(), email: 'o@p.test', name: '관리자', isOwner: true }],
        invites: [],
      });
      return { id };
    }
    if (method === 'create-project') return { id: randomUUID() };
    const t = this.teams.get(String(p.teamId));
    if (!t) throw new Error('없는 팀');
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
const penpot = new FakePenpot();
const mark = randomUUID().slice(0, 6);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function room(kind: string): Promise<string> {
  const made = ok(
    await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind,
      name: `사람 ${mark}`,
    }),
    201,
  );
  return made.id ?? made.room.id;
}

async function sync(roomId: string): Promise<void> {
  const res = await api.request('POST', `/api/rooms/${roomId}/penpot/sync`, owner);
  assert.equal(res.status, 204, res.text);
}

before(async () => {
  await penpot.start();
  process.env.MOIDA_PENPOT_URL = penpot.origin;
  api = await ApiClient.start();
  owner = await api.signIn();
  const setting = ok(await api.get('/api/penpot-settings', owner));
  ok(
    await api.request('PUT', '/api/penpot-settings', owner, {
      token: TOKEN,
      version: setting.version,
    }),
  );
});
after(async () => {
  // 다음 파일(penpot.api.test)이 빈 설정에서 시작하게 토큰을 지운다
  const setting = ok(await api.get('/api/penpot-settings', owner));
  ok(
    await api.request('PUT', '/api/penpot-settings', owner, {
      token: '',
      version: setting.version,
    }),
  );
  await api.close();
  penpot.close();
});

describe('Penpot 사람 칸', () => {
  test('팀을 맞추기 전 409, 디자인 작업이 아니면 422', async () => {
    const design = await room('design');
    const early = await api.get(`/api/rooms/${design}/penpot/people`, owner);
    assert.equal(early.status, 409, early.text);
    assert.equal(early.json().reason, 'penpot_not_ready');
    const browser = await room('browser');
    const wrong = await api.get(`/api/rooms/${browser}/penpot/people`, owner);
    assert.equal(wrong.status, 422, wrong.text);
    assert.equal(wrong.json().reason, 'not_design');
  });

  test('방문자 · write 기기는 못 한다', async () => {
    const design = await room('design');
    await sync(design);
    assert.notEqual((await api.get(`/api/rooms/${design}/penpot/people`)).status, 200);
    const device = await api.writeDevice(owner, `penpot-people-${mark}`);
    const res = await fetch(`${api.baseUrl}/api/rooms/${design}/penpot/invites`, {
      method: 'POST',
      headers: { authorization: `Bearer ${device}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'x@p.test', role: 'viewer' }),
    });
    assert.equal(res.status, 403);
  });

  test('관리자: 초대 → 받기 링크, 들어오면 멤버, 역할 바꾸기 · 빼기', async () => {
    const design = await room('design');
    await sync(design);
    const first = ok(await api.get(`/api/rooms/${design}/penpot/people`, owner));
    assert.deepEqual(
      first.members.map((m: Json) => [m.email, m.owner]),
      [['o@p.test', true]],
    );

    const bad = await api.request('POST', `/api/rooms/${design}/penpot/invites`, owner, {
      email: 'not-mail',
      role: 'admin',
    });
    assert.equal(bad.status, 400, bad.text);

    const sent = ok(
      await api.request('POST', `/api/rooms/${design}/penpot/invites`, owner, {
        email: 'Kim@P.test',
        role: 'viewer',
      }),
      201,
    );
    assert.equal(sent.email, 'kim@p.test');
    assert.ok(String(sent.link).startsWith(`${penpot.origin}/#/auth/verify-token?token=`));
    const invited = ok(await api.get(`/api/rooms/${design}/penpot/people`, owner));
    assert.deepEqual(invited.invites, [
      { email: 'kim@p.test', role: 'viewer', expired: false, moda: false, owner: false },
    ]);

    // 초대를 받기 전에도 역할을 바꾼다
    const editor = ok(
      await api.request('PATCH', `/api/rooms/${design}/penpot/people`, owner, {
        email: 'kim@p.test',
        role: 'editor',
      }),
    );
    assert.equal(editor.invites[0].role, 'editor');

    penpot.accept('kim@p.test');
    const again = await api.request('POST', `/api/rooms/${design}/penpot/invites`, owner, {
      email: 'kim@p.test',
      role: 'viewer',
    });
    assert.equal(again.status, 409, again.text);
    assert.equal(again.json().reason, 'penpot_member');

    const viewer = ok(
      await api.request('PATCH', `/api/rooms/${design}/penpot/people`, owner, {
        email: 'kim@p.test',
        role: 'viewer',
      }),
    );
    assert.deepEqual(
      viewer.members.find((m: Json) => m.email === 'kim@p.test'),
      { email: 'kim@p.test', name: 'Kim', role: 'viewer', moda: false, owner: false },
    );

    const fixed = await api.request('PATCH', `/api/rooms/${design}/penpot/people`, owner, {
      email: 'o@p.test',
      role: 'viewer',
    });
    assert.equal(fixed.status, 422, fixed.text);
    assert.equal(fixed.json().reason, 'penpot_fixed');

    const gone = ok(
      await api.request(
        'DELETE',
        `/api/rooms/${design}/penpot/people?email=${encodeURIComponent('kim@p.test')}`,
        owner,
      ),
    );
    assert.deepEqual(
      gone.members.map((m: Json) => m.email),
      ['o@p.test'],
    );
    const missing = await api.request(
      'DELETE',
      `/api/rooms/${design}/penpot/people?email=nobody%40p.test`,
      owner,
    );
    assert.equal(missing.status, 404, missing.text);
  });

  test('Moda 에이전트는 바꾸지 못한다', async () => {
    const design = await room('design');
    await sync(design);
    ok(
      await api.request('POST', `/api/rooms/${design}/penpot/invites`, owner, {
        email: AgentLogins.MODA_EMAIL,
        role: 'editor',
      }),
      201,
    );
    const listed = ok(await api.get(`/api/rooms/${design}/penpot/people`, owner));
    assert.equal(listed.invites[0].moda, true);
    const res = await api.request(
      'DELETE',
      `/api/rooms/${design}/penpot/people?email=${encodeURIComponent(AgentLogins.MODA_EMAIL)}`,
      owner,
    );
    assert.equal(res.status, 422, res.text);
    assert.equal(res.json().reason, 'penpot_fixed');
  });
});
