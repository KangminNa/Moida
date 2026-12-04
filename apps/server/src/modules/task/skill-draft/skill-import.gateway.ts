import { ExternalFailure, RuleViolation } from '../../platform';
import { PublicHttpsGateway } from '../web/public-https.gateway';

// 바깥 스킬 가져오기 (docs/운영.md 13.5 P7): 관리자가 준 주소의 SKILL.md 하나를 GET으로 받는다.
// 바깥에 붙는 규칙은 PublicHttpsGateway (https만 · 내부망 막기 · 확인한 주소로만). 리다이렉트는 따라가지 않는다
// (GitHub의 blob 주소는 raw 주소로 바꿔 부른다). 받은 글은 믿지 않는 자료라 SkillDraft · SkillRisks가 거른다.
// 본문은 로그 · 오류 글에 싣지 않는다
export class SkillImportGateway extends PublicHttpsGateway {
  static readonly MAX_BYTES = 128 * 1024;
  protected readonly name = '스킬 가져오기';
  protected readonly agent = 'Moida/1.0 (skill import)';
  protected override readonly timeoutMs = 10_000;
  private static readonly BLOB = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/;

  /** 주소의 글 (UTF-8). 200이 아니면 실패 */
  async fetch(url: string): Promise<string> {
    const target = await this.pin(SkillImportGateway.rawOf(url));
    const answer = await this.call(async (signal) => {
      const res = await this.open(
        target,
        'GET',
        { accept: 'text/plain, text/markdown' },
        null,
        signal,
      );
      if (res.statusCode !== 200) {
        res.destroy();
        return { status: res.statusCode ?? 0, text: '' };
      }
      const body = await PublicHttpsGateway.readAll(res, SkillImportGateway.MAX_BYTES);
      return { status: 200, text: body.toString('utf8') };
    });
    if (answer.status !== 200) throw new ExternalFailure(`주소가 ${answer.status}로 답했어요`);
    return answer.text;
  }

  /** github.com의 파일 보기 주소는 raw 주소로 바꾼다. 그 밖은 그대로 */
  private static rawOf(raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new RuleViolation('주소가 올바르지 않아요');
    }
    const found = url.hostname === 'github.com' ? SkillImportGateway.BLOB.exec(url.pathname) : null;
    if (!found) return url;
    return new URL(`https://raw.githubusercontent.com/${found[1]}/${found[2]}/${found[3]}`);
  }
}
