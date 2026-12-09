import { BaseRequest } from '../../platform';
import type { SkillDraftFields } from './skill-draft';
import type { SkillImportAsk } from './skill-import.policy';

/**
 * MCP propose_skill { request_id, action?, name, roles?, use_when, body?, source_url?, note? } (작업 토큰, 2026-11-28).
 * 모양만 본다: 뜻(앞부분 · 길이 · 위험한 글 · 역할 키)은 SkillDraft가 본다
 */
export class ProposeSkillInput extends BaseRequest {
  private static readonly BODY_MAX = 96 * 1024;

  private constructor(readonly fields: SkillDraftFields) {
    super();
  }

  static from(raw: unknown): ProposeSkillInput {
    return BaseRequest.read(raw, (f) => {
      const roles = f.optionalTextList('roles', 7, 20) ?? [];
      const sourceUrl = f.optionalText('source_url', 500);
      if (sourceUrl !== null && !/^https?:\/\/\S+$/.test(sourceUrl))
        f.reject('source_url', 'http(s) 주소예요');
      return new ProposeSkillInput({
        requestId: f.requestId('request_id'),
        action: f.optionalText('action', 10) ?? 'write',
        name: f.text('name', 40),
        roles,
        description: f.text('use_when', 1024),
        body: f.optionalText('body', ProposeSkillInput.BODY_MAX),
        sourceUrl,
        note: f.optionalText('note', 500) ?? '',
      });
    });
  }
}

/**
 * 바깥 스킬 가져오기 POST api/skill-drafts/import { url, name?, useWhen?, roles?, note? } (관리자, docs/운영.md 13.5 P7).
 * 모양만 본다: 받은 글의 뜻은 SkillImport · SkillDraft가 본다
 */
export class ImportSkillInput extends BaseRequest {
  private constructor(readonly ask: SkillImportAsk) {
    super();
  }

  static from(raw: unknown): ImportSkillInput {
    return BaseRequest.read(raw, (f) => {
      const url = f.text('url', 500);
      if (!/^https:\/\/\S+$/.test(url)) f.reject('url', 'https 주소예요');
      return new ImportSkillInput({
        url,
        name: f.optionalText('name', 40),
        useWhen: f.optionalText('useWhen', 1024),
        roles: f.optionalTextList('roles', 7, 20) ?? [],
        note: f.optionalText('note', 500),
      });
    });
  }
}
