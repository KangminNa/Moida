import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type JsonWebKey,
  sign,
  verify,
} from 'node:crypto';

/** 공개 키 하나 (JWKS의 한 줄) */
export interface PublicJwk {
  readonly kty: 'RSA';
  readonly kid: string;
  readonly use: 'sig';
  readonly alg: 'RS256';
  readonly n: string;
  readonly e: string;
}

// 서명한 토큰 (JWS compact, RS256, RFC 7515 · 7518). 라이브러리 없이 node:crypto로만 쓴다 (작업장 W2c, OIDC의 ID 토큰 · 접근 토큰).
// 무엇을 담는지는 쓰는 모듈이 정한다: 여기는 머리 · 내용 · 서명의 모양과 검사뿐이다
export class Jws {
  /** 새 서명 키 (RSA 2048). 개인 키는 PEM(PKCS#8) — 저장은 부르는 쪽이 서버 키로 잠근다 */
  static newKey(kid: string): { privatePem: string; jwk: PublicJwk } {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const raw = publicKey.export({ format: 'jwk' }) as JsonWebKey;
    return {
      privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      jwk: { kty: 'RSA', kid, use: 'sig', alg: 'RS256', n: String(raw.n), e: String(raw.e) },
    };
  }

  /** 내용에 서명한다 */
  static sign(kid: string, privatePem: string, payload: Readonly<Record<string, unknown>>): string {
    const head = Jws.part({ alg: 'RS256', typ: 'JWT', kid });
    const body = Jws.part(payload);
    const signature = sign('sha256', Buffer.from(`${head}.${body}`), createPrivateKey(privatePem));
    return `${head}.${body}.${signature.toString('base64url')}`;
  }

  /** 이 키로 서명한 RS256 토큰이면 내용, 아니면 null (만료 같은 내용 검사는 부르는 쪽) */
  static verify(token: string, keys: readonly PublicJwk[]): Record<string, unknown> | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [head, body, signature] = parts as [string, string, string];
    const header = Jws.read(head);
    if (!header || header.alg !== 'RS256') return null;
    const key = keys.find((k) => k.kid === header.kid);
    if (!key) return null;
    const ok = verify(
      'sha256',
      Buffer.from(`${head}.${body}`),
      createPublicKey({ key: { kty: key.kty, n: key.n, e: key.e }, format: 'jwk' }),
      Buffer.from(signature, 'base64url'),
    );
    return ok ? Jws.read(body) : null;
  }

  private static part(value: Readonly<Record<string, unknown>>): string {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
  }

  private static read(part: string): Record<string, unknown> | null {
    try {
      const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
}
