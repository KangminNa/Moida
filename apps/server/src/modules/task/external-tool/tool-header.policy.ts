import { RuleViolation } from '../../platform';

// 토큰을 실을 머리글 이름의 규칙 (ExternalTool의 header_name, 2026-12-05 엔티티가 300줄을 넘지 않게 나눔).
// 글자 · 숫자 · - 40자, 요청의 모양을 바꾸는 머리글(host · content-* · transfer-encoding · connection)은 받지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class ToolHeader {
  private static readonly NAME = /^[A-Za-z0-9-]{1,40}$/;
  private static readonly RESERVED = [
    'host',
    'content-length',
    'content-type',
    'transfer-encoding',
    'connection',
  ];

  /** 빈 글 · null이면 토큰 없는 도구 (null) */
  static check(value: string | null): string | null {
    if (value === null || value.trim() === '') return null;
    const header = value.trim();
    if (!ToolHeader.NAME.test(header) || ToolHeader.RESERVED.includes(header.toLowerCase()))
      throw new RuleViolation('토큰을 실을 머리글 이름이 맞지 않아요 (예: Authorization)');
    return header;
  }
}
