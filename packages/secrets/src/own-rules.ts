import type { Span } from './leak-rules';

interface OwnRule {
  /** 이름 붙은 그룹 value가 비밀값. 없으면 찾은 것 전체 */
  readonly regex: RegExp;
  readonly check?: (value: string) => boolean;
}

const digit = (value: string) => /\d/.test(value);

/** `$DB_PASSWORD` · `${…}` · `<비밀번호>` · `****`처럼 값이 아니라 자리를 적은 것 */
const placeholder = (value: string) =>
  /^(?:\$(?:[A-Z_][A-Z0-9_]*|[a-z_]+)|\$\{[^}]*\}?|\$\([^)]*\)?|<[^>]*>?|\{\{?[^}]*\}{0,2}|%\w+%|\*+|[xX]{4,}|\.{3}|-+|:-.*)[)}\]>.:/\\]*$|^(?:process\.env|import\.meta|os\.environ|\[(?:비밀|지움))/.test(
    value,
  );

/** 코드의 식 (`this.makeToken(…)`, `config.key2`, 정규식). 값이 아니다 */
const code = (value: string) =>
  /^(?:new\b|\/|[A-Za-z_$][\w$]*(?:[.?!]+[\w$]+)*[([])/.test(value) ||
  /^[A-Za-z_$][\w$]*(?:[.?]+[A-Za-z_$][\w$]*)+$/.test(value);

const NAMES =
  'password|passwd|pwd|passphrase|secret|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|token|credentials?';

/**
 * gitleaks가 찾지 못하는 모양 (2026-12-25에 재 봤다): 짧은 비밀번호, Bearer 토큰, 주소 속 비밀번호, 말로 적은 비밀번호.
 * 아래 앞의 여덟은 모양만으로 확실한 토큰이라 값의 뒤섞임을 보지 않는다
 */
const RULES: readonly OwnRule[] = [
  {
    regex:
      /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/dg,
  },
  { regex: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})/dg },
  { regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/dg },
  {
    regex:
      /\bxox[abprs]-[A-Za-z0-9-]{10,}|https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/dg,
  },
  { regex: /\bsk-[A-Za-z0-9_-]{20,}/dg, check: digit },
  { regex: /\bAIza[0-9A-Za-z_-]{35}/dg },
  { regex: /\bmoida_[a-z]{2,6}_[A-Za-z0-9_-]{20,}/dg, check: digit },
  { regex: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/dg },
  // 환경 변수: DB_PASSWORD=correcthorse. 이름이 확실해 숫자가 없어도 지운다
  {
    regex:
      /\b[A-Z][A-Z0-9_]{0,60}(?:PASSWORD|PASSWD|PWD|SECRET|TOKEN|API_?KEY|ACCESS_KEY|PRIVATE_KEY|SECRET_KEY|CREDENTIALS?)(?:_OLD|_NEW|_\d+)?=["']?(?<value>[^\s"'`,;]{6,300})/dg,
    check: (v) => !placeholder(v) && !/^\d+$/.test(v),
  },
  // 설정 · 코드: "dbPassword": "hunter22", jwt_secret: abc123def. 숫자가 섞였을 때만 (없으면 코드의 이름과 가르지 못한다).
  // 셸의 기본값 자리(${DB_PASSWORD:-…})는 넘어간다
  {
    regex: new RegExp(
      `[\\w-]{0,60}?(?:${NAMES})["']?\\s{0,5}[:=](?!-[^\\s}]{0,200}\\})\\s{0,5}["']?(?<value>[^\\s"'\`,;]{6,300})`,
      'dgi',
    ),
    check: (v) => digit(v) && !placeholder(v) && !code(v) && !/^\d+$/.test(v),
  },
  {
    regex: /\b(?:Bearer|Basic)\s{1,3}(?<value>[A-Za-z0-9_.~+/=-]{16,})/dg,
    check: digit,
  },
  // 로그인 쿠키: Cookie: sid=…; theme=dark
  {
    regex: /\b(?:Set-)?Cookie:\s{0,3}(?<value>[^\r\n'"]{8,4000})/dgi,
    check: (v) => v.includes('='),
  },
  // .netrc: machine example.com login me password hunter22
  {
    regex: /\blogin\s{1,5}\S{1,100}\s{1,5}password\s{1,5}(?<value>\S{3,200})/dg,
    check: (v) => !placeholder(v),
  },
  // 주소 속 비밀번호: postgres://app:hunter22@db:5432/app
  {
    regex: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"']{0,100}:(?<value>[^\s/@"'{}]{3,200})@/dgi,
    check: (v) => !placeholder(v),
  },
  // curl -u admin:hunter22 (gitleaks의 curl 규칙은 긴 글에서 느려 뺐다)
  {
    regex: /\s(?:-u|--user)[ =]{1,3}["']?[^\s:"']{1,100}:(?<value>[^\s"']{3,200})/dg,
    check: (v) => !placeholder(v),
  },
  // 말로 적은 것: "비밀번호는 hunter22야", "password is hunter22"
  {
    regex:
      /(?:비밀번호|비번|패스워드|암호)(?:는|은|가|이|를|을)?\s{0,3}[:=]?\s{0,3}["'`]?(?<value>[!-~]{6,100})/dg,
    check: (v) => digit(v) && !placeholder(v),
  },
  {
    regex: /\b(?:password|passphrase|api key|token)\s+is\s+["'`]?(?<value>[^\s"'`,;]{6,100})/dgi,
    check: (v) => digit(v) && !placeholder(v),
  },
];

/** 우리 규칙이 찾은 자리 */
export function* ownSpans(text: string): Generator<Span> {
  for (const { regex, check } of RULES)
    for (const found of text.matchAll(regex)) {
      const span = found.indices?.groups?.value ?? found.indices?.[0];
      if (span && (!check || check(text.slice(...span)))) yield span;
    }
}
