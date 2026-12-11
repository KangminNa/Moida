// read_url로 받은 글이 본문인지 (2026-12-11, Agent Reach의 public-web 내용 검사에서 가져옴).
// page: 본문이 있다 · shell: 글이 거의 없는 HTML(자바스크립트로 그리는 페이지) · wall: 로그인 · 사람 확인 화면.
// 조심스럽게 본다: 제목 전체가 로그인 · 확인 말이거나 본문이 "로그인하세요"뿐일 때만 wall. 본문 안의 로그인 링크는 wall이 아니다.
// 본문이라고 해서 다 받았다는 뜻은 아니다 (잘림은 truncated, 그 밖은 지시문 read-url-note가 말한다).
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class WebWall {
  /** 이보다 짧은 HTML 본문은 껍데기로 본다 */
  static readonly SHELL_MAX = 300;
  private static readonly WALL =
    'log\\s*in|sign\\s*in|join\\s+now|just a moment|attention required|access denied|security verification|verify you are human|are you a robot|captcha|로그인|본인\\s*확인|보안\\s*문자|자동\\s*입력\\s*방지|접근이\\s*(?:거부|제한)|잠시만\\s*기다려(?:\\s*주(?:세요|십시오))?';
  private static readonly WALL_TITLE = new RegExp(
    `^(?:${WebWall.WALL})[.!…\\s]*(?:[-|·:].*)?$`,
    'i',
  );
  private static readonly LOGIN_ONLY =
    /^(?:(?:please\s+)?(?:log\s*in|sign\s*in)(?:\s+to\s+continue)?[.!?\s]*|(?:로그인(?:이\s*필요해요|이\s*필요합니다|\s*후\s*이용(?:해\s*주세요|하세요)?|하세요|해\s*주세요)?[.!\s]*))+$/i;

  static of(title: string, text: string, html: boolean): 'page' | 'shell' | 'wall' {
    const body = text.trim();
    if (WebWall.WALL_TITLE.test(title.trim()) || (body && WebWall.LOGIN_ONLY.test(body)))
      return 'wall';
    return html && body.length < WebWall.SHELL_MAX ? 'shell' : 'page';
  }
}
