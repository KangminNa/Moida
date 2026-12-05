import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';

// Moda 에이전트의 바깥 도구 로그인 표 (docs/작업장.md 14.7, W3f-0): Penpot에 Moda 계정으로 들어갈 때
// workshop이 표 하나를 만들어 서버 브라우저가 연 OIDC 승인 주소에 붙이고, account의 OIDC가 그 표를 한 번 받아 Moda로 로그인시킨다.
// 사람의 쿠키가 없는 서버 브라우저의 새 컨텍스트에서만 쓴다. 표는 이 프로세스 메모리에만 5분 · 한 번 (원문은 남기지 않는다).
// account는 workshop을 가져오지 않아 platform에 둔다
@Injectable()
export class AgentLogins {
  static readonly TTL_MS = 5 * 60_000;
  /** Moda 에이전트의 바깥 도구 계정 주소 (Penpot은 메일로 사람을 맞춘다). .invalid라 메일이 가지 않는다 */
  static readonly MODA_EMAIL = 'moda@agent.invalid';
  static readonly MODA_NAME = 'Moda 에이전트';
  private readonly tickets = new Map<string, { spaceId: string; until: number }>();

  /** 그 공간의 Moda로 로그인할 표 하나 (원문) */
  issue(spaceId: string, now: Date): string {
    this.sweep(now);
    const raw = randomBytes(32).toString('base64url');
    this.tickets.set(AgentLogins.hash(raw), {
      spaceId,
      until: now.getTime() + AgentLogins.TTL_MS,
    });
    return raw;
  }

  /** 표를 받는다: 맞고 아직이면 그 공간 id (다시는 받지 못한다), 아니면 null */
  take(raw: string, now: Date): string | null {
    const key = AgentLogins.hash(raw);
    const found = this.tickets.get(key);
    this.tickets.delete(key);
    return found && found.until > now.getTime() ? found.spaceId : null;
  }

  private sweep(now: Date): void {
    for (const [key, t] of this.tickets) if (t.until <= now.getTime()) this.tickets.delete(key);
  }

  private static hash(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }
}
