import { BaseGateway, ExternalFailure } from '../../platform';

/** Penpot 팀의 한 사람 (팀 멤버 · 받지 않은 초대) */
export interface PenpotPerson {
  /** 팀 멤버의 Penpot 프로필 id. 초대는 null */
  readonly profileId: string | null;
  readonly email: string;
  /** owner · admin · editor · viewer */
  readonly role: string;
  /** 초대가 끝났는가 (멤버는 false) */
  readonly expired: boolean;
}

// Penpot RPC (docs/작업장.md 13.7, W2c): /api/main/methods/<이름>, 접근 토큰은 `Authorization: Token <토큰>`.
// JSON으로 보내고 받는다 (Penpot이 camelCase ↔ kebab을 바꾼다). 트랜잭션 밖에서 부른다.
// 주소(MOIDA_PENPOT_URL)가 없으면 Penpot 연결이 꺼진 것이다. 오류 문구에 토큰 · 초대 토큰을 싣지 않는다
export class PenpotGateway extends BaseGateway {
  static readonly ANONYMOUS = '00000000-0000-0000-0000-000000000000';
  protected readonly name = 'Penpot';
  protected override readonly timeoutMs = 15_000;

  constructor(
    /** Penpot의 바깥 주소 (출처). 없으면 null */
    readonly origin: string | null,
  ) {
    super();
  }

  static fromEnv(env: Readonly<Record<string, string | undefined>>): PenpotGateway {
    const raw = env.MOIDA_PENPOT_URL?.trim();
    return new PenpotGateway(raw ? new URL(raw).origin : null);
  }

  /** 토큰의 프로필 (틀린 토큰이면 Penpot은 익명 프로필을 준다 → null) */
  async profile(token: string): Promise<{ id: string; email: string } | null> {
    const got = await this.rpc(token, 'get-profile', {});
    const id = String(got.id ?? '');
    return id && id !== PenpotGateway.ANONYMOUS ? { id, email: String(got.email ?? '') } : null;
  }

  /** 팀 하나와 그 안의 프로젝트 하나 → [팀 id, 프로젝트 id] */
  async createTeam(token: string, name: string): Promise<[string, string]> {
    const team = await this.rpc(token, 'create-team', { name });
    const teamId = String(team.id);
    const project = await this.rpc(token, 'create-project', { teamId, name });
    return [teamId, String(project.id)];
  }

  /** 팀 멤버와 받지 않은 초대 */
  async people(token: string, teamId: string): Promise<PenpotPerson[]> {
    const members = await this.list(token, 'get-team-members', { teamId });
    const invites = await this.list(token, 'get-team-invitations', { teamId });
    return [
      ...members.map((m) => ({
        profileId: String(m.id),
        email: String(m.email ?? '').toLowerCase(),
        role: m.isOwner ? 'owner' : m.isAdmin ? 'admin' : m.canEdit ? 'editor' : 'viewer',
        expired: false,
      })),
      ...invites.map((i) => ({
        profileId: null,
        email: String(i.email ?? '').toLowerCase(),
        role: String(i.role ?? ''),
        expired: i.expired === true,
      })),
    ];
  }

  /** 초대를 만들고(끝난 것은 새로) 그 초대 토큰을 받는다 */
  async invite(token: string, teamId: string, email: string, role: string): Promise<string> {
    await this.rpc(token, 'create-team-invitations', { teamId, emails: [email], role });
    return this.inviteToken(token, teamId, email);
  }

  /** 받지 않은 초대의 토큰 (같은 초대를 받는 링크) */
  async inviteToken(token: string, teamId: string, email: string): Promise<string> {
    const got = await this.rpc(token, 'get-team-invitation-token', { teamId, email });
    const value = String(got.token ?? '');
    if (!value) throw new ExternalFailure('Penpot이 초대 토큰을 주지 않았어요');
    return value;
  }

  async setRole(token: string, teamId: string, person: PenpotPerson, role: string): Promise<void> {
    if (person.profileId)
      await this.rpc(token, 'update-team-member-role', {
        teamId,
        memberId: person.profileId,
        role,
      });
    else
      await this.rpc(token, 'update-team-invitation-role', { teamId, email: person.email, role });
  }

  async remove(token: string, teamId: string, person: PenpotPerson): Promise<void> {
    if (person.profileId)
      await this.rpc(token, 'delete-team-member', { teamId, memberId: person.profileId });
    else await this.rpc(token, 'delete-team-invitation', { teamId, email: person.email });
  }

  /** 그 팀 · 프로젝트의 파일 목록 화면 */
  projectUrl(teamId: string, projectId: string): string {
    return `${this.base()}/#/dashboard/files?team-id=${teamId}&project-id=${projectId}`;
  }

  /** 초대 받기 화면 (Penpot 로그인은 OIDC로) */
  acceptUrl(inviteToken: string): string {
    return `${this.base()}/#/auth/verify-token?token=${encodeURIComponent(inviteToken)}`;
  }

  private base(): string {
    if (!this.origin) throw new ExternalFailure('Penpot 주소(MOIDA_PENPOT_URL)가 없어요');
    return this.origin;
  }

  private async list(
    token: string,
    method: string,
    body: object,
  ): Promise<Record<string, unknown>[]> {
    const got = await this.rpc(token, method, body);
    return Array.isArray(got) ? (got as Record<string, unknown>[]) : [];
  }

  private async rpc(token: string, method: string, body: object): Promise<Record<string, unknown>> {
    const url = `${this.base()}/api/main/methods/${method}`;
    const text = await this.call(async (signal) => {
      const res = await fetch(url, {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Token ${token}`,
        },
        body: JSON.stringify(body),
      });
      const out = await res.text();
      if (!res.ok) throw new Error(`${method}: 답 코드 ${res.status} ${PenpotGateway.reason(out)}`);
      return out;
    });
    if (!text) return {};
    const value: unknown = JSON.parse(text);
    return (value ?? {}) as Record<string, unknown>;
  }

  /** Penpot 오류의 code만 (hint에 주소가 담길 수 있어 싣지 않는다) */
  private static reason(text: string): string {
    try {
      const body = JSON.parse(text) as { code?: unknown };
      return typeof body.code === 'string' ? body.code.slice(0, 80) : '';
    } catch {
      return '';
    }
  }
}
