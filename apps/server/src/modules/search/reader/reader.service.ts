import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AttemptLimiter,
  BaseService,
  CodeMail,
  Database,
  EmailAddress,
  InvalidRequest,
  ReaderActor,
  VerifyCodes,
} from '../../platform';
import { TermsQuery } from '../terms/terms.query';
import { Reader } from './reader';
import type { ReaderCodeInput, ReaderPlace, ReaderVerifyInput } from './reader.input';
import { ReaderRepository } from './reader.repository';
import { ReaderSession } from './reader-session';

// 가입 · 로그인 (docs/검색.md 13b): 메일 → 6자리 코드 → 가입이자 로그인. 비밀번호는 없다.
// 코드는 서버 메모리에만 (VerifyCodes: 10분 · 5번 틀리면 버림 · 60초 뒤 다시 받기), 메일은 메일 플러그인의 길(CodeMail).
// 가입한 주소인지 드러내지 않는다: 코드 요청의 답은 늘 204이고 가입 여부와 상관없이 같은 메일을 보낸다.
// 처음 주소면 지금 약관 · 개인정보처리방침의 판에 동의해야 한다 (아니면 422 consent_required, 코드는 그대로 살아 있다).
// 시도 제한 (서버 메모리, IP는 저장하지 않는다, 공간마다): 코드 보내기 곳마다 1시간 10통 · 주소마다 1시간 5통(넘으면 보내지 않고 204),
// 틀린 코드 곳마다 15분 20번, 가입 곳마다 1시간 5번
@Injectable()
export class ReaderService extends BaseService {
  private static readonly WRONG_CODE = '맞지 않거나 시간이 지난 코드예요';
  private readonly codes = new VerifyCodes();
  private readonly sendsByPlace = new AttemptLimiter(10, 60 * 60_000);
  private readonly sendsByAddress = new AttemptLimiter(5, 60 * 60_000);
  private readonly wrong = new AttemptLimiter(20, 15 * 60_000);
  private readonly joins = new AttemptLimiter(5, 60 * 60_000);

  constructor(
    db: Database,
    private readonly mail: CodeMail,
    private readonly terms: TermsQuery,
  ) {
    super(db);
  }

  /** 코드를 보낸다. 답은 늘 같다 (한도를 넘어도 보내지 않을 뿐). 메일 플러그인이 없으면 502 */
  sendCode(place: ReaderPlace, req: ReaderCodeInput): void {
    const email = ReaderService.address(req.email);
    this.mail.assertReady();
    try {
      this.sendsByPlace.hit(ReaderService.placeOf(place));
      this.sendsByAddress.hit(`${place.spaceId}:${email}`);
    } catch {
      return;
    }
    let code: string;
    try {
      code = this.codes.issue(ReaderService.key(place, email));
    } catch {
      return;
    }
    this.mail.post(
      email,
      `검색 로그인 코드 ${code}`,
      [
        `검색 로그인 인증코드: ${code}`,
        '',
        `${VerifyCodes.TTL_MS / 60_000}분 안에 화면에 넣어 주세요. 처음이면 이 코드로 가입돼요.`,
        '요청하지 않았다면 이 메일을 무시하세요.',
      ].join('\n'),
    );
  }

  /**
   * 코드 확인 → (처음이면 가입) → 로그인. 처음 주소인데 동의가 없거나 지금 판이 아니면 422 consent_required (코드는 남긴다).
   * 약관이 아직 없으면 422 terms_closed
   */
  async verify(place: ReaderPlace, req: ReaderVerifyInput): Promise<[Reader, ReaderSession]> {
    const email = ReaderService.address(req.email);
    const key = ReaderService.key(place, email);
    const at = ReaderService.placeOf(place);
    this.wrong.check(at);
    if (!this.codes.check(key, req.code)) {
      this.wrong.fail(at);
      throw new InvalidRequest(new Map([['code', ReaderService.WRONG_CODE]]));
    }
    const now = new Date();
    const current = await this.terms.versions(place.spaceId);
    const result = await this.transaction(async (tx): Promise<[Reader, ReaderSession]> => {
      const repo = new ReaderRepository(tx);
      await repo.lockEmail(place.spaceId, email);
      let reader = await repo.byEmail(place.spaceId, email);
      if (!reader) {
        reader = Reader.join(place.spaceId, email, req.agree, current, now);
        this.joins.hit(at);
        await repo.save(reader);
      }
      const session = ReaderSession.start(reader.id, now);
      await repo.startSession(session);
      return [reader, session];
    });
    this.codes.use(key);
    return result;
  }

  /** 로그아웃: 그 쿠키의 로그인만 끝낸다 (없으면 그냥 지나간다) */
  async logout(token: string | null): Promise<void> {
    if (!token) return;
    await this.transaction((tx) => new ReaderRepository(tx).endSession(token, new Date()));
  }

  /** 탈퇴: 주소를 지우고 모든 로그인을 끝낸다. 쓴 횟수 줄은 남는다 (누구인지 알 수 없다) */
  async leave(actor: Actor): Promise<void> {
    const me = ReaderActor.require(actor);
    await this.transaction(async (tx) => {
      const repo = new ReaderRepository(tx);
      const reader = await repo.lock(me.readerSpaceId, me.id);
      const now = new Date();
      reader.leave(now);
      await repo.save(reader);
      await repo.endAll(reader.id, now);
    });
  }

  /** 로그인을 쓸 때마다 끝나는 날을 미룬다 */
  async seen(token: string): Promise<void> {
    await this.transaction((tx) => new ReaderRepository(tx).seen(token, new Date()));
  }

  private static address(raw: string): string {
    const email = EmailAddress.clean(raw);
    if (!email) throw new InvalidRequest(new Map([['email', '메일 주소 모양이 아니에요']]));
    return email;
  }

  private static key(place: ReaderPlace, email: string): string {
    return `search-reader:${place.spaceId}:${email}`;
  }

  private static placeOf(place: ReaderPlace): string {
    return `${place.spaceId}:${AttemptLimiter.place(place.ip)}`;
  }
}
