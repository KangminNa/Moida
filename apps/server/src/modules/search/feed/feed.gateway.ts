import { Injectable } from '@nestjs/common';
import { BaseGateway, RuleViolation } from '../../platform';

// 공공데이터 API 부르기 (docs/검색.md 13f). 트랜잭션 밖에서 부른다. GET 한 번 · https만 · 넘겨주기 없음 ·
// 답은 JSON 2MB까지 · 20초. 주소에는 서비스 키가 들어 있어 오류 문구 · 기록에 주소를 싣지 않는다 (원칙 8)
@Injectable()
export class FeedGateway extends BaseGateway {
  static readonly BYTES_MAX = 2 * 1024 * 1024;
  protected readonly name = 'API 수집';
  protected override readonly timeoutMs = 20_000;

  async json(address: string): Promise<unknown> {
    if (!address.startsWith('https://')) throw new RuleViolation('https 주소만 불러요');
    const text = await this.call(async (signal) => {
      const res = await fetch(address, {
        signal,
        redirect: 'error',
        headers: { accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`답 코드 ${res.status}`);
      const length = Number(res.headers.get('content-length') ?? 0);
      if (length > FeedGateway.BYTES_MAX) throw new Error('답이 2MB를 넘어요');
      const body = await res.arrayBuffer();
      if (body.byteLength > FeedGateway.BYTES_MAX) throw new Error('답이 2MB를 넘어요');
      return new TextDecoder().decode(body);
    });
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new RuleViolation('JSON 답이 아니에요 (주소에 JSON으로 받는 칸을 넣어 주세요)');
    }
  }
}
