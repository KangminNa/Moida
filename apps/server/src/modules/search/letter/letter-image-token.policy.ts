import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SecretBox } from '../../platform';

// 발행분 회차의 그림 링크 t (작업장 W4c, docs/작업장.md 15.3): 회차 id · 장 번호 + 서버 키의 HMAC. DB에 저장하지 않는다.
// 메일 플러그인은 그림을 메일에 넣지 않고 링크로 그린다 (열람 추적 · 깨짐 막기). 받은 사람만 링크를 안다.
// 열쇠는 SecretBox.derive('search-letter-image'): 서버 키를 바꾸면 옛 링크는 열리지 않는다
export class LetterImageToken {
  private static readonly LABEL = 'search-letter-image';
  private static readonly SIG = 22;

  constructor(private readonly box: SecretBox) {}

  sign(issueId: string, page: number): string {
    const body = `${issueId}.${page}`;
    return `${body}.${this.mac(body)}`;
  }

  /** t → 회차 · 장 (서명이 맞지 않으면 null) */
  open(token: string): { issueId: string; page: number } | null {
    const [id = '', page = '', sig = ''] = token.split('.');
    if (!/^[0-9a-f-]{36}$/.test(id) || !/^([1-9]|1\d|20)$/.test(page)) return null;
    if (sig.length !== LetterImageToken.SIG) return null;
    const want = Buffer.from(this.mac(`${id}.${page}`));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got)
      ? { issueId: id, page: Number(page) }
      : null;
  }

  private mac(body: string): string {
    return createHmac('sha256', this.box.derive(LetterImageToken.LABEL))
      .update(body)
      .digest('base64url')
      .slice(0, LetterImageToken.SIG);
  }
}
