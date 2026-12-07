import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { type SecretBox, type ServiceKeyProof, ServiceKeys, Unauthenticated } from '../../platform';

// 바깥 연결의 비밀 (docs/바깥연결.md, 2026-12-07): 키 원문은 만든 응답에 한 번, DB에는 sha256만.
// 요청 · 웹훅 서명 비밀은 저장하지 않고 서버 키에서 키마다 만든다 (서버 키를 바꾸면 함께 바뀐다)
export class ServiceSecret {
  /** 서명한 때와 서버 시각이 이만큼까지 달라도 받는다 (지난 서명을 다시 보내는 것을 막는다) */
  static readonly SKEW_SECONDS = 300;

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

  /** 키의 요청 서명 비밀 (msk_ + base64url): 바깥 서비스가 요청마다 서명한다 */
  static requestOf(box: SecretBox, keyId: string): string {
    const mac = createHmac('sha256', box.derive('service-request')).update(keyId).digest();
    return `msk_${mac.toString('base64url')}`;
  }

  /**
   * 요청의 서명 v1 = HMAC-SHA256(요청 비밀, "<t>.<METHOD>.<경로와 쿼리>.<본문>"). 없거나 맞지 않거나 시각이 5분 넘게 다르면
   * 401 bad_signature (까닭은 하나로: 무엇이 틀렸는지 알려 주지 않는다)
   */
  static assertRequest(secret: string, proof: ServiceKeyProof, now: Date): void {
    const parts = new Map(
      (proof.signature ?? '').split(',').map((p) => p.trim().split('=', 2) as [string, string]),
    );
    const t = Number(parts.get('t'));
    const v1 = Buffer.from(parts.get('v1') ?? '', 'hex');
    const expect = createHmac('sha256', secret)
      .update(`${t}.${proof.method}.${proof.path}.${proof.body}`)
      .digest();
    const fresh =
      Number.isInteger(t) && Math.abs(now.getTime() / 1000 - t) <= ServiceSecret.SKEW_SECONDS;
    if (!fresh || v1.length !== expect.length || !timingSafeEqual(v1, expect))
      throw new Unauthenticated('요청 서명이 맞지 않아요 (X-Moida-Signature)').because(
        'bad_signature',
      );
  }

  /** X-Moida-Signature 값: t=<unix 초>,v1=<hex HMAC-SHA256("<t>.<본문>")> */
  static signature(secret: string, unix: number, body: string): string {
    const v1 = createHmac('sha256', secret).update(`${unix}.${body}`).digest('hex');
    return `t=${unix},v1=${v1}`;
  }
}
