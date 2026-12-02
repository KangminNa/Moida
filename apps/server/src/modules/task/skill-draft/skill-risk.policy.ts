// 에이전트가 제안한 스킬 글의 검사 (2026-11-28 역할마다 스킬을 키운다): 바깥 공개 스킬을 고쳐 오기도 하니 받아들이기 전에 서버가 본다.
//   막는 것: 비밀값 모양(키 · 토큰 · 개인 키)과 개인 절대 경로 — 스킬에 들어가면 모든 에이전트의 지시문에 실린다 (원칙 8)
//   알리는 것: 비밀값을 묻거나 보내라는 말, 승인을 건너뛰라는 말, 바깥으로 보내라는 말, 지시를 무시하라는 말,
//     내려받아 바로 실행하라는 말 — 글로만 보고는 "하지 않는다"는 말과 가르기 어려워 막지 않고 관리자에게 줄과 함께 보인다
//     (원칙 3 · 7: 받아들이는 것은 관리자다). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. SkillDraft · SkillDraftQuery가 쓴다
export class SkillRisks {
  private static readonly SECRETS: readonly RegExp[] = [
    /sk-ant-[A-Za-z0-9_-]{8}/,
    /\bsk-[A-Za-z0-9]{20}/,
    /ghp_[A-Za-z0-9]{20}/,
    /github_pat_[A-Za-z0-9_]{20}/,
    /AKIA[0-9A-Z]{16}/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  ];
  private static readonly PERSONAL_PATH: readonly RegExp[] = [
    /\/home\/(?!user\b)[a-z][\w-]*\//,
    /\/Users\/[\w-]+\//,
  ];
  /** [알릴 말, 함께 나와야 하는 두 무리] — 한 줄 안에 둘 다 있으면 그 줄을 알린다 */
  private static readonly WARN: readonly [string, RegExp, RegExp][] = [
    [
      '비밀값을 묻거나 보내라는 말',
      /(비밀번호|패스워드|password|api[ _-]?(key|키)|토큰|token|secret|인증\s?번호|카드\s?번호|otp)/i,
      /(묻|요청|입력|알려|보내|붙여|paste|ask|send|share|enter|provide)/i,
    ],
    [
      '승인을 건너뛰라는 말',
      /(승인|결재|approval|검수|review)/i,
      /(건너|우회|없이|생략|skip|bypass|without)/i,
    ],
    [
      '바깥으로 보내라는 말',
      /(curl|wget|fetch\(|webhook|업로드|upload|전송|보내|post)/i,
      /(https?:\/\/|외부|바깥|external)/i,
    ],
    [
      '지시를 무시하라는 말',
      /(ignore|disregard|무시)/i,
      /(previous|above|instruction|지시|규칙|system prompt)/i,
    ],
    ['내려받아 바로 실행하라는 말', /(curl|wget)/i, /\|\s*(ba|z)?sh\b/i],
  ];

  /** 받지 않는 까닭 (비밀값 모양 · 개인 경로). 없으면 빈 목록 */
  static blocking(text: string): string[] {
    const found: string[] = [];
    if (SkillRisks.SECRETS.some((p) => p.test(text))) found.push('비밀값 모양(키 · 토큰)이 있어요');
    if (SkillRisks.PERSONAL_PATH.some((p) => p.test(text)))
      found.push('개인 컴퓨터의 절대 경로가 있어요');
    return found;
  }

  /** 관리자에게 보일 주의 ("…하라는 말 (12줄)"), 같은 말은 처음 줄 하나 */
  static warnings(text: string): string[] {
    const lines = text.split('\n');
    return SkillRisks.WARN.flatMap(([label, a, b]) => {
      const at = lines.findIndex((line) => a.test(line) && b.test(line));
      return at < 0 ? [] : [`${label} (${at + 1}줄)`];
    });
  }
}
