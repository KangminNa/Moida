import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AttemptLimiter,
  BaseService,
  Conflict,
  Database,
  EmailAddress,
  InvalidRequest,
  PasswordHasher,
  Unauthenticated,
} from '../../platform';
import { type Owner, WebSession } from './owner';
import type { OwnerEmailInput } from './owner.input';
import { OwnerRepository } from './owner.repository';

// 로그인 메일 바꾸기 (2026-11-26, 아이디로 만든 계정을 메일로 옮기는 길). 지금 비밀번호가 맞아야 한다.
// 메일 인증코드(비밀번호 찾기 · 새 메일 확인)는 메일 플러그인과 함께 2026-12-16에 지웠다:
// 비밀번호를 잊으면 서버에서 pnpm run owner reset-password.
// 틀린 비밀번호는 곳마다 15분에 10번 (서버 메모리)
@Injectable()
export class OwnerMailService extends BaseService {
  private readonly wrong = new AttemptLimiter(WebSession.TRIES_PER_PLACE, 15 * 60_000);

  constructor(
    db: Database,
    private readonly hasher: PasswordHasher,
  ) {
    super(db);
  }

  /** 로그인 메일을 바꾼다: 지금 비밀번호가 맞아야 한다. 로그인은 그대로 */
  async changeEmail(
    actor: Actor,
    token: string | null,
    req: OwnerEmailInput,
    ip: string,
  ): Promise<Owner> {
    if (actor.kind !== 'owner' || !token) throw new Unauthenticated('로그인해 주세요');
    const tokenHash = WebSession.hash(token);
    const found = await new OwnerRepository(this.db.sql).findBySession(tokenHash);
    if (!found) throw new Unauthenticated('로그인해 주세요');
    const email = EmailAddress.clean(req.email);
    if (!email) throw new InvalidRequest(new Map([['email', '메일 주소 모양이 아니에요']]));
    const place = AttemptLimiter.place(ip);
    this.wrong.check(place);
    if (!(await this.hasher.verify(req.password, found.passwordHash))) {
      this.wrong.fail(place);
      throw new InvalidRequest(new Map([['password', '지금 비밀번호를 다시 확인해 주세요']]));
    }
    return this.transaction(async (tx) => {
      const owners = new OwnerRepository(tx);
      const current = await owners.findBySession(tokenHash);
      if (!current) throw new Unauthenticated('로그인해 주세요');
      if (!current.usesEmail(email) && (await owners.findByLogin(email)))
        throw new Conflict('이미 쓰는 메일이에요');
      current.useEmail(email);
      await owners.save(current);
      return current;
    });
  }
}
