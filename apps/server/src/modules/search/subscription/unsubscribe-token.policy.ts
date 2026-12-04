import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SecretBox } from '../../platform';

// 해지 링크의 t (docs/검색.md 13d): 구독 id + 서버 키의 HMAC. DB에 저장하지 않고, 같은 구독이면 늘 같은 값이다
// (메일마다 다르지 않아도 된다: 해지는 그 구독 하나만 멈추고, 그 사람의 다른 정보를 드러내지 않는다).
// 열쇠는 SecretBox.derive('search-unsubscribe'): 서버 키를 바꾸면 옛 링크는 풀리지 않는다 (해지 화면에서 로그인해 끄면 된다)
export class UnsubscribeToken {
  private static readonly LABEL = 'search-unsubscribe';
  private static readonly SIG = 22;

  constructor(private readonly box: SecretBox) {}

  /** 구독 id → t */
  sign(subscriptionId: string): string {
    return `${subscriptionId}.${this.mac(subscriptionId)}`;
  }

  /** t → 구독 id (서명이 맞지 않으면 null) */
  open(token: string): string | null {
    const [id = '', sig = ''] = token.split('.');
    if (!/^[0-9a-f-]{36}$/.test(id) || sig.length !== UnsubscribeToken.SIG) return null;
    const want = Buffer.from(this.mac(id));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got) ? id : null;
  }

  private mac(id: string): string {
    return createHmac('sha256', this.box.derive(UnsubscribeToken.LABEL))
      .update(id)
      .digest('base64url')
      .slice(0, UnsubscribeToken.SIG);
  }
}
