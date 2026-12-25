import { SecretScrubber } from '@moida/secrets';
import { Injectable } from '@nestjs/common';
import { SecretBox } from './secret-box';

/** 민감정보를 지운 자리 하나. 값은 남기지 않고 어느 칸에서 무엇을 지웠는지만 */
export class Redaction {
  static readonly SECRET = 'secret';

  constructor(
    readonly section: string,
    readonly label: string,
  ) {}

  static restore(raw: Readonly<Record<string, unknown>>): Redaction {
    return new Redaction(String(raw.section ?? ''), String(raw.label ?? ''));
  }

  toJSON(): object {
    return { kind: Redaction.SECRET, section: this.section, label: this.label };
  }
}

// 남긴 글은 고칠 수 없으므로 넣기 전에 서버가 지운다. 비밀값(토큰 · 키 · 비밀번호)은 러너 · 앱과 함께 쓰는 @moida/secrets가
// 이름표 `[비밀 3f2a]`로 바꾸고(docs/비밀가리기.md), 개인정보는 `[지움: 종류]`를 남긴다. 값은 어디에도 남기지 않는다.
// 무엇을 지울지(어느 칸)는 쓰는 모듈이 정한다. 새 비밀값 모양은 packages/secrets의 규칙에 더한다.
// 개인정보(PERSONAL)는 에이전트 실행의 기록(원문 · 인수인계 메모)에만 건다: 사람이 쓴 글의 연락처까지 지우면 안 되어서다 (기획서 결정 2026-11-17).
@Injectable()
export class SensitivePolicy {
  private readonly secrets: SecretScrubber;

  /** 이름표는 서버 키로 만든다: 어느 세션에서든 같은 값은 같은 이름표다 */
  constructor(box: SecretBox) {
    this.secrets = new SecretScrubber(box.ready ? box.derive('secret-mark') : undefined);
  }

  /** 개인정보: 모양이 확실한 것만. 주민번호는 생년월일 자리까지, 카드 번호는 Luhn 검사까지 맞아야 지운다 */
  private static readonly PERSONAL: ReadonlyArray<
    readonly [string, RegExp, ((found: string) => boolean)?]
  > = [
    [
      '주민등록번호',
      /(?<![\w-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[- ]?[1-8]\d{6}(?![\w-])/g,
    ],
    [
      '카드 번호',
      /(?<![\w-])(?:(?:\d{4}[- ]?){3}\d{4}|\d{4}[- ]?\d{6}[- ]?\d{5})(?![\w-])/g,
      (found) => SensitivePolicy.luhn(found.replace(/\D/g, '')),
    ],
    [
      '전화번호',
      /(?<![\w+-])(?:\+82[- ]?|0)(?:1[016789]|2|[3-6][1-5]|70)[- .]?\d{3,4}[- .]?\d{4}(?![\w-])/g,
    ],
    [
      '이메일',
      /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/g,
    ],
  ];

  /** 비밀값만 가린다 (AI에게 보이는 글) */
  hide(text: string): string {
    return this.secrets.scrub(text);
  }

  /**
   * 글 하나에서 지운다. section은 지운 자리를 알리는 칸 이름, personal이면 개인정보도 마스킹한다 (에이전트 기록만).
   * [지운 글, 무엇을 지웠는지]
   */
  scrub(section: string, text: string, personal = false): readonly [string, readonly Redaction[]] {
    const found: Redaction[] = [];
    let cleaned = this.hide(text);
    if (cleaned !== text) found.push(new Redaction(section, '비밀값'));
    if (!personal) return [cleaned, found];
    for (const [label, pattern, check] of SensitivePolicy.PERSONAL) {
      cleaned = cleaned.replace(pattern, (hit) => {
        if (check && !check(hit)) return hit;
        found.push(new Redaction(section, label));
        return `[지움: ${label}]`;
      });
    }
    return [cleaned, found];
  }

  /** 카드 번호의 검사 숫자 (Luhn): 오른쪽에서 두 번째 자리부터 하나 건너 두 배 */
  private static luhn(digits: string): boolean {
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
      sum += d;
    }
    return sum % 10 === 0;
  }
}
