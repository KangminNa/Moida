import { createHash, createHmac, randomBytes } from 'node:crypto';
import { type SecretBox, ServiceKeys } from '../../platform';

// 바깥 연결의 비밀 (docs/바깥연결.md, 2026-12-07): 키 원문은 만든 응답에 한 번, DB에는 sha256만.
// 웹훅 서명 비밀은 저장하지 않고 서버 키에서 키마다 만든다 (서버 키를 바꾸면 함께 바뀐다)
export class ServiceSecret {
  /** 새 키 원문 (moida_svc_ + 32바이트) */
  static token(): string {
    return `${ServiceKeys.PREFIX}${randomBytes(32).toString('base64url')}`;
  }

  static hashOf(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** 키의 웹훅 서명 비밀 (whsec_ + base64url) */
  static webhookOf(box: SecretBox, keyId: string): string {
    const mac = createHmac('sha256', box.derive('service-webhook')).update(keyId).digest();
    return `whsec_${mac.toString('base64url')}`;
  }

  /** X-Moida-Signature 값: t=<unix 초>,v1=<hex HMAC-SHA256("<t>.<본문>")> */
  static signature(secret: string, unix: number, body: string): string {
    const v1 = createHmac('sha256', secret).update(`${unix}.${body}`).digest('hex');
    return `t=${unix},v1=${v1}`;
  }
}
