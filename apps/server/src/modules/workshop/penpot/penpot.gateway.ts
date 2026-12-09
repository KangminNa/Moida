import { BaseGateway, ExternalFailure } from '../../platform';

/** Penpot 팀의 한 사람 (팀 멤버 · 받지 않은 초대) */
export interface PenpotPerson {
  /** 팀 멤버의 Penpot 프로필 id. 초대는 null */
  readonly profileId: string | null;
  readonly email: string;
  /** Penpot의 이름. 초대는 빈 글자 */
  readonly name: string;
  /** owner · admin · editor · viewer */
  readonly role: string;
  /** 초대가 끝났는가 (멤버는 false) */
  readonly expired: boolean;
}

/** 프로젝트의 파일 하나 (W2d) */
export interface PenpotFile {
  readonly id: string;
  readonly name: string;
  /** Penpot이 고칠 때마다 올리는 번호 */
  readonly revn: number;
  readonly modifiedAt: string | null;
  /** 대시보드 썸네일 (assets/by-id). 없으면 null */
  readonly thumbnailId: string | null;
}

// Penpot RPC (docs/작업장.md 13.7, W2c): /api/main/methods/<이름>, 접근 토큰은 `Authorization: Token <토큰>`.
// JSON으로 보내고 받는다 (Penpot이 camelCase ↔ kebab을 바꾼다). 트랜잭션 밖에서 부른다.
// 주소(MOIDA_PENPOT_URL)가 없으면 Penpot 연결이 꺼진 것이다. 오류 문구에 토큰 · 초대 토큰을 싣지 않는다
export class PenpotGateway extends BaseGateway {
  static readonly ANONYMOUS = '00000000-0000-0000-0000-000000000000';
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  /** 내보내기 · 그림 받기는 본문까지 이만큼 (묶음이 클 수 있다) */
  private static readonly OPEN_MS = 300_000;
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
        name: String(m.name ?? ''),
        role: m.isOwner ? 'owner' : m.isAdmin ? 'admin' : m.canEdit ? 'editor' : 'viewer',
        expired: false,
      })),
      ...invites.map((i) => ({
        profileId: null,
        email: String(i.email ?? '').toLowerCase(),
        name: '',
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

  /** 빈 파일 만들기 (room_design_new, 2026-12-07: AI가 Penpot에서 새로 그릴 때) → 새 파일 id */
  async createFile(token: string, projectId: string, name: string): Promise<string> {
    const made = await this.rpc(token, 'create-file', { projectId, name: name.slice(0, 250) });
    const id = String(made.id ?? '');
    if (!PenpotGateway.UUID.test(id)) throw new ExternalFailure('Penpot이 파일을 만들지 않았어요');
    return id;
  }

  /** 파일 사본 (W3f-1: AI가 그리는 "<이름> · AI 제안", 같은 프로젝트에) → 새 파일 id */
  async duplicate(token: string, fileId: string, name: string): Promise<string> {
    const made = await this.rpc(token, 'duplicate-file', { fileId, name });
    const id = String(made.id ?? '');
    if (!PenpotGateway.UUID.test(id)) throw new ExternalFailure('Penpot이 사본을 만들지 않았어요');
    return id;
  }

  /** 파일 이름 바꾸기 (K2c: AI 사본을 본 파일로 적용할 때 원본 · 사본을 맞바꾼다) */
  async rename(token: string, fileId: string, name: string): Promise<void> {
    await this.rpc(token, 'rename-file', { id: fileId, name: name.slice(0, 250) });
  }

  /** 캔버스 댓글 (W3f-1: 원본 파일의 보드 위 자리에, Moda의 토큰으로) */
  async commentOn(
    token: string,
    at: { fileId: string; pageId: string; frameId: string; x: number; y: number },
    content: string,
  ): Promise<void> {
    await this.rpc(token, 'create-comment-thread', {
      fileId: at.fileId,
      pageId: at.pageId,
      frameId: at.frameId,
      position: { x: at.x, y: at.y },
      content,
    });
  }

  /** 프로필 설정 (W3f-0: Moda의 MCP 켜기 mcpEnabled) */
  async setProps(token: string, props: Record<string, unknown>): Promise<void> {
    await this.rpc(token, 'update-profile-props', { props });
  }

  /** 파일을 여는 작업 화면 주소 (W3f-1: 서버 브라우저의 Moda 탭) */
  workspaceUrl(teamId: string, fileId: string): string {
    return `${this.base()}/#/workspace?team-id=${teamId}&file-id=${fileId}`;
  }

  /** 초대를 그 사람의 토큰으로 받는다 (W3f-0: Moda 에이전트는 화면 없이 팀에 들어온다) */
  async acceptInvite(token: string, inviteToken: string): Promise<void> {
    await this.rpc(token, 'verify-token', { token: inviteToken });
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

  /** 프로젝트의 파일들 (W2d, docs/작업장.md 13.8) */
  async files(token: string, projectId: string): Promise<PenpotFile[]> {
    const rows = await this.list(token, 'get-project-files', { projectId });
    return rows
      .filter((f) => PenpotGateway.UUID.test(String(f.id ?? '')))
      .map((f) => ({
        id: String(f.id),
        name: String(f.name ?? '').trim() || 'Penpot 파일',
        revn: Math.max(0, Math.trunc(Number(f.revn) || 0)),
        modifiedAt: typeof f.modifiedAt === 'string' ? f.modifiedAt : null,
        thumbnailId: PenpotGateway.UUID.test(String(f.thumbnailId ?? ''))
          ? String(f.thumbnailId)
          : null,
      }));
  }

  /**
   * 파일 전체를 .penpot 묶음으로 (export-binfile, 그림까지 담음). Penpot 2.x는 진행을 SSE로 보내고 끝에
   * 받을 주소를 준다: 그 주소(Penpot과 같은 출처만)를 받는다. 묶음을 바로 주는 판이면 그대로 흘린다
   */
  async exportFile(token: string, fileId: string): Promise<AsyncIterable<Uint8Array>> {
    const res = await this.open(token, `${this.base()}/api/main/methods/export-binfile`, {
      fileId,
      includeLibraries: false,
      embedAssets: true,
    });
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('event-stream') && !type.includes('json')) return this.chunks(res);
    const text = await res.text();
    const url = this.assetUrl(text);
    if (!url) throw new ExternalFailure('Penpot이 내보낸 파일의 주소를 주지 않았어요');
    return this.chunks(await this.open(token, url, null));
  }

  /** 썸네일 그림 (assets/by-id) */
  async thumbnail(token: string, thumbnailId: string): Promise<AsyncIterable<Uint8Array>> {
    if (!PenpotGateway.UUID.test(thumbnailId)) throw new ExternalFailure('틀린 썸네일 id예요');
    return this.chunks(await this.open(token, `${this.base()}/assets/by-id/${thumbnailId}`, null));
  }

  /** 그 팀 · 프로젝트의 파일 목록 화면 */
  projectUrl(teamId: string, projectId: string): string {
    return `${this.base()}/#/dashboard/files?team-id=${teamId}&project-id=${projectId}`;
  }

  /** 파일 하나의 편집기 (콘솔 U4c Penpot 화면) */
  fileUrl(teamId: string, fileId: string): string {
    return `${this.base()}/#/workspace?team-id=${teamId}&file-id=${fileId}`;
  }

  /** 초대 받기 화면 (Penpot 로그인은 OIDC로) */
  acceptUrl(inviteToken: string): string {
    return `${this.base()}/#/auth/verify-token?token=${encodeURIComponent(inviteToken)}`;
  }

  private base(): string {
    if (!this.origin) throw new ExternalFailure('Penpot 주소(MOIDA_PENPOT_URL)가 없어요');
    return this.origin;
  }

  /** 내보내기 끝의 받을 주소: Penpot과 같은 출처의 절대 주소나 /assets/ 경로 (마지막 것) */
  private assetUrl(text: string): string | null {
    const origin = this.base();
    let found: string | null = null;
    for (const raw of text.match(/(?:https?:\/\/[^\s"'\\]+|\/assets\/[^\s"'\\]+)/g) ?? []) {
      try {
        const url = new URL(raw, origin);
        if (url.origin === origin) found = url.toString();
      } catch {
        // 주소가 아니면 넘어간다
      }
    }
    return found;
  }

  /** 오래 걸리는 받기 (본문을 다 읽을 때까지 OPEN_MS). body가 null이면 GET */
  private open(token: string, url: string, body: object | null): Promise<Response> {
    return this.call(async () => {
      const res = await fetch(url, {
        method: body === null ? 'GET' : 'POST',
        signal: AbortSignal.timeout(PenpotGateway.OPEN_MS),
        redirect: 'error',
        headers: {
          ...(body === null ? {} : { 'content-type': 'application/json' }),
          authorization: `Token ${token}`,
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      });
      if (!res.ok || !res.body) {
        const reason = PenpotGateway.reason(await res.text());
        throw new Error(`답 코드 ${res.status} ${reason}`);
      }
      return res;
    });
  }

  /** 본문을 조각으로. 읽다가 끊기면 ExternalFailure */
  private async *chunks(res: Response): AsyncIterable<Uint8Array> {
    if (!res.body) return;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) yield chunk;
    } catch (e) {
      throw new ExternalFailure(
        `Penpot에서 받다가 끊겼어요: ${e instanceof Error ? e.name : '까닭 모름'}`,
      );
    }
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
