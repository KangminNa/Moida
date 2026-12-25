import { Injectable } from '@nestjs/common';
import { type Actor, BaseService } from '../../platform';
import { WebSession } from './owner';

// 끝난 로그인 지우기 (2026-12-25, docs/테이블설계.md 9장): 만료 · 무효가 된 지 30일이 지난 로그인 · 토큰 · 승인 코드 · 입장권.
// 남기는 것:
//   웹 로그인   만든 지 WebSession.KNOWN_DAYS 안의 것 (새 곳에서 로그인했는지 견줄 주소)
//   OAuth 토큰  무효가 됐어도 본래 만료 뒤 30일까지 (훔친 갱신 토큰을 다시 쓰는 것을 알아챈다), 기기마다 가장 새것 하나 (마지막으로 쓴 때)
@Injectable()
export class LoginPurgeService extends BaseService {
  static readonly KEEP_DAYS = 30;

  /** 보관 기간이 지난 줄을 지운다. 지운 수 */
  async purge(actor: Actor, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
    const before = ago(LoginPurgeService.KEEP_DAYS);
    return this.transaction(async (tx) => {
      const gone = [
        await tx`
          DELETE FROM account.web_sessions
          WHERE least(expires_at, revoked_at) < ${before} AND created_at < ${ago(WebSession.KNOWN_DAYS)}`,
        await tx`
          DELETE FROM account.oauth_tokens t
          WHERE t.expires_at < ${before} AND EXISTS (
            SELECT 1 FROM account.oauth_tokens n
            WHERE n.device_id = t.device_id AND (n.created_at, n.id) > (t.created_at, t.id))`,
        await tx`
          DELETE FROM account.device_tokens WHERE least(expires_at, revoked_at) < ${before}`,
        await tx`DELETE FROM account.oauth_codes WHERE expires_at < ${before}`,
        await tx`DELETE FROM account.enter_tickets WHERE expires_at < ${before}`,
      ];
      return gone.reduce((sum, rows) => sum + rows.count, 0);
    });
  }
}
