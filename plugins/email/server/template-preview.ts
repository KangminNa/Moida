import { type Actor, Operation, Read, type Work } from '../../../apps/server/src/plugin-api';
import type { MailTemplate } from './mail-template';
import { NoticeMail } from './notice-mail';
import { MailPreviewView } from './views';

/**
 * GET /api/p/email/template/preview (관리자, 2026-11-29): 지금 메일 템플릿(설정 › 플러그인 › email의 머리 이름 ·
 * 강조색 · 바닥글)에 담은 소식 한 통. 콘솔 메일 화면이 스크립트 없는 틀(sandbox iframe)에 그린다.
 * 링크의 앞부분과 그 주소가 이 Moida의 주소와 다른지도 (2026-11-29)
 */
export class TemplatePreview extends Read<null> {
  readonly name = 'templatePreview';
  readonly allow = Operation.OWNER;

  constructor(
    private readonly template: MailTemplate,
    private readonly site: string,
    /** 링크 주소가 이 Moida의 웹 주소 · 공통 앱 도메인과 다른가 (2026-11-29) */
    private readonly foreign: boolean,
  ) {
    super();
  }

  input(): null {
    return null;
  }

  async run(_work: Work, _actor: Actor): Promise<MailPreviewView> {
    const parts = NoticeMail.sample(this.site);
    const subject = '(광고) 이번 주 소식';
    return new MailPreviewView(
      this.template.html(subject, parts),
      this.template.text(parts),
      this.site,
      this.foreign,
    );
  }
}
