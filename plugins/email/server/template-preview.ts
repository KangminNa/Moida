import { type Actor, Operation, Read, type Work } from '../../../apps/server/src/plugin-api';
import { MailTemplate } from './mail-template';
import { NoticeMail } from './notice-mail';
import { MailPreviewView } from './views';

/**
 * GET /api/p/email/template/preview (관리자, 2026-11-29): 지금 메일 템플릿(설정 › 플러그인 › email의 머리 이름 ·
 * 강조색 · 바닥글)에 담은 소식 한 통. 콘솔 메일 화면이 스크립트 없는 틀(sandbox iframe)에 그린다.
 * 링크의 앞부분과 그 주소가 이 Moida의 주소와 다른지도 (2026-11-29).
 * 콘솔 U3(2026-12-06): ?templateName · templateColor · templateFooter를 주면 저장 전의 값으로 그린다 (저장하지 않는다)
 */
/** 저장하기 전의 칸 (콘솔 U3 메일 화면의 바로 보이는 미리 보기). 없는 칸은 저장된 값 */
type Draft = {
  templateName: string | null;
  templateColor: string | null;
  templateFooter: string | null;
};

export class TemplatePreview extends Read<Draft> {
  readonly name = 'templatePreview';
  readonly allow = Operation.OWNER;

  constructor(
    /** 저장된 설정 (머리 이름 · 강조색 · 바닥글) */
    private readonly settings: ReadonlyMap<string, string>,
    private readonly site: string,
    /** 링크 주소가 이 Moida의 웹 주소 · 공통 앱 도메인과 다른가 (2026-11-29) */
    private readonly foreign: boolean,
  ) {
    super();
  }

  input(raw: unknown): Draft {
    return this.fields(raw, (f) => ({
      templateName: f.optionalText('templateName', 200),
      templateColor: f.optionalText('templateColor', 20),
      templateFooter: f.optionalText('templateFooter', 2000),
    }));
  }

  async run(_work: Work, _actor: Actor, draft: Draft): Promise<MailPreviewView> {
    // 같은 규칙(MailTemplate.of)으로 고친 칸을 읽는다: 틀린 색은 기본색, 긴 바닥글은 잘린다
    const template = MailTemplate.of({
      get: (key) => draft[key as keyof Draft] ?? this.settings.get(key),
    });
    const parts = NoticeMail.sample(this.site);
    const subject = '(광고) 이번 주 소식';
    return new MailPreviewView(
      template.html(subject, parts),
      template.text(parts),
      this.site,
      this.foreign,
    );
  }
}
