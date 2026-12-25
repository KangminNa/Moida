import { randomBytes } from 'node:crypto';
import { SecretScrubber } from '@moida/secrets';

const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL|AUTH)/i;

/**
 * 손이 Moda로 보내는 글에서 비밀을 가린다 (원칙 8, docs/비밀가리기.md). 셸의 출력 · 파일의 글에 섞인 토큰 · 키를 이름표로.
 * 이 컴퓨터의 환경 변수 가운데 이름이 비밀 같은 것(TOKEN · SECRET …)의 값은 모양을 보지 않고 가린다.
 * 다 막지는 못한다: 비밀 파일은 아예 읽지 않는 것(FilePaths.secret)이 먼저다
 */
export class SecretMask {
  /** 앱이 켜져 있는 동안 어느 손에서든 같은 값은 같은 이름표 */
  private static readonly KEY = randomBytes(32);
  private readonly scrubber: SecretScrubber;

  constructor(env: Readonly<Record<string, string | undefined>> = process.env) {
    const values = Object.entries(env).flatMap(([name, value]) =>
      SECRET_NAME.test(name) && value ? [value] : [],
    );
    this.scrubber = new SecretScrubber(SecretMask.KEY, values);
  }

  hide(text: string): string {
    return this.scrubber.scrub(text);
  }

  /** 이름표가 든 글인가. 그대로 쓰면 원래 비밀값이 지워진다 */
  static marked(text: string): boolean {
    return SecretScrubber.marked(text);
  }
}
