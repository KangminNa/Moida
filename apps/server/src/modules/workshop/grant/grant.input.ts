import { BaseRequest, EmailAddress, type RequestFields } from '../../platform';
import { GrantTarget } from './grant-target';

// 참여 입력 (docs/작업장.md 12.4 · 12.5). 권한 값의 뜻은 Grant가 본다

/** { projectId | roomId } 둘 중 하나 (둘 다거나 없으면 틀린 칸). 대상은 GrantTarget.of로 만든다 */
function targetOf(f: RequestFields): [string | null, string | null] {
  const projectId = f.optionalText('projectId', 36) === null ? null : f.uuid('projectId');
  const roomId = f.optionalText('roomId', 36) === null ? null : f.uuid('roomId');
  if ((projectId === null) === (roomId === null))
    f.reject('roomId', '프로젝트나 작업 중 하나만 골라 주세요');
  return [projectId, roomId];
}

/** 초대 { requestId, projectId | roomId, email, role } */
export class InviteInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    private readonly ids: [string | null, string | null],
    readonly email: string,
    readonly role: string,
  ) {
    super();
  }

  get target(): GrantTarget {
    return GrantTarget.of(...this.ids);
  }

  static from(raw: unknown): InviteInput {
    return BaseRequest.read(raw, (f) => {
      const email = EmailAddress.clean(f.text('email', EmailAddress.MAX + 10));
      if (email === null) f.reject('email', '메일 주소 모양이 아니에요');
      return new InviteInput(f.uuid('requestId'), targetOf(f), email ?? '', f.text('role', 20));
    });
  }
}

/** 참여 링크 열기 { projectId | roomId, role } */
export class JoinLinkInput extends BaseRequest {
  private constructor(
    private readonly ids: [string | null, string | null],
    readonly role: string,
  ) {
    super();
  }

  get target(): GrantTarget {
    return GrantTarget.of(...this.ids);
  }

  static from(raw: unknown): JoinLinkInput {
    return BaseRequest.read(raw, (f) => new JoinLinkInput(targetOf(f), f.text('role', 20)));
  }
}

/** 권한 바꾸기 · 빼기 { version, role?, remove? } */
export class GrantChangeInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly role: string | null,
    readonly remove: boolean,
  ) {
    super();
  }

  static from(id: string, raw: unknown): GrantChangeInput {
    const body = { ...((raw ?? {}) as object), id } as Record<string, unknown>;
    return BaseRequest.read(body, (f) => {
      const role = f.optionalText('role', 20);
      const remove = body.remove === undefined ? false : f.boolean('remove');
      if (role === null && !remove) f.reject('role', '바꿀 권한이나 빼기를 골라 주세요');
      return new GrantChangeInput(f.uuid('id'), f.version(), role, remove);
    });
  }
}

/** 청한 참여 정하기 { version } */
export class GrantDecideInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly approve: boolean,
  ) {
    super();
  }

  static from(id: string, raw: unknown, approve: boolean): GrantDecideInput {
    return BaseRequest.read(
      { ...((raw ?? {}) as object), id },
      (f) => new GrantDecideInput(f.uuid('id'), f.version(), approve),
    );
  }
}

/** 참여 목록 ?project= | ?room= | ?state=requested (청한 참여: 대상 없이 공간 전체, 승인 화면) */
export class GrantListInput extends BaseRequest {
  private constructor(
    readonly projectId: string | null,
    readonly roomId: string | null,
    readonly requested: boolean,
  ) {
    super();
  }

  static from(raw: unknown): GrantListInput {
    return BaseRequest.read(raw, (f) => {
      const projectId = f.optionalText('project', 36) === null ? null : f.uuid('project');
      const roomId = f.optionalText('room', 36) === null ? null : f.uuid('room');
      const state = f.optionalText('state', 20);
      if (state !== null && state !== 'requested') f.reject('state', 'requested만 받아요');
      const requested = state === 'requested';
      if (projectId !== null && roomId !== null)
        f.reject('room', '프로젝트나 작업 중 하나만 골라 주세요');
      else if (!requested && projectId === null && roomId === null)
        f.reject('room', '프로젝트나 작업 중 하나만 골라 주세요');
      return new GrantListInput(projectId, roomId, requested);
    });
  }
}

/** 초대 받기 · 참여 청하기 { token } */
export class TokenInput extends BaseRequest {
  private constructor(readonly token: string) {
    super();
  }

  static from(raw: unknown): TokenInput {
    return BaseRequest.read(raw, (f) => {
      const token = f.text('token', 100).trim();
      if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) f.reject('token', '링크가 맞지 않아요');
      return new TokenInput(token);
    });
  }
}

/** id 하나 (참여 링크 끄기) */
export class LinkIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): LinkIdInput {
    return BaseRequest.read({ id }, (f) => new LinkIdInput(f.uuid('id')));
  }
}
