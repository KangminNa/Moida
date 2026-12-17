// 손이 서버(Moda)로 보내는 글에서 비밀을 가린다 (원칙 8, docs/허브.md 8f장).
// 셸의 출력 · 파일의 글에 섞인 토큰 · 키를 *** 로. 두 가지를 본다:
//   1) 이 컴퓨터의 환경 변수 가운데 이름이 비밀 같은 것(TOKEN · SECRET · KEY …)의 값 (8자 이상)
//   2) 알려진 토큰 모양 (OpenAI · Anthropic sk-, GitHub, AWS 키, Slack, Google API 키, 개인 키 덩어리)
// 다 막지는 못한다: 비밀 파일은 아예 읽지 않는 것(FilePaths.secret)이 먼저다

const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL|AUTH)/i;

const PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
];

export class SecretMask {
  private readonly values: readonly string[];

  constructor(env: Readonly<Record<string, string | undefined>> = process.env) {
    this.values = Object.entries(env)
      .filter(([name, value]) => SECRET_NAME.test(name) && value !== undefined && value.length >= 8)
      .map(([, value]) => value as string)
      .sort((a, b) => b.length - a.length);
  }

  hide(text: string): string {
    let out = text;
    for (const value of this.values) out = out.split(value).join('***');
    for (const pattern of PATTERNS) out = out.replace(pattern, '***');
    return out;
  }
}
